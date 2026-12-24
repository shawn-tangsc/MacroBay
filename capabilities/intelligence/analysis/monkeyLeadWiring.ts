/**
 * 热点 / 博主帖 → 辰龙 `lead` 线索的判定接线（2026-12-24 晚补）。
 *
 * 背景：`monkeyLeadQuestion` / `parseMonkeyLeadAnswer` 早已就绪，但没有任何生产调用方，
 * 所以 12-24 交接库里 `handoff_kind='lead'` 为 0 条，辰龙的线索队列永远空。
 * 本模块把两路接起来：
 * - 热点（执行者青尾）：每轮只对当前在榜话题判一次「会不会影响价格交易」；同一话题同一讨论数不重判，
 *   讨论数翻倍（内容变化）才重判；可能影响 → `hot:<topicSlug>` 的 lead 记录。
 * - 博主帖（执行者墨尾）：每帖判一次；可能影响 → `x-post:<statusId>` 的 lead 记录；不影响只留判定记录。
 *
 * 红线：lead 不写 `confirmation` / `handoffDecision` / `type` / `magnitude` / `sensitivity`（store 也会拒）；
 * 只校验形状（affects 是/否、池内标的），不按措辞拦；池外标的进 `gaps`；没判出来（ask 失败或形状不合格）
 * 不写判定记录，下一轮再试；给巳蛇的博主帖全量读口不经过这里，不被 lead 结果筛。
 */
import {
  MONKEY_HANDOFF_INSTRUMENT_POOL,
  type LeadHandoffWrite,
  type MonkeyHandoffInstrument,
  type MonkeyHandoffRecord,
  type MonkeyHandoffWriteRecord
} from '../contracts/monkeyHandoff'
import { marketInfoOfClassification } from '../contracts/squareHotTopics'
import type { BloggerFeedView, BloggerPostView } from '../contracts/bloggerPosts'
import type { SquareHotTopicTopicState } from '../square-hot-topics/squareHotTopicsStore'
import type { MonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { monkeyLeadQuestion, parseMonkeyLeadAnswer, type MonkeyLeadAnswer } from './monkeyLeadQuestion'

export type MonkeyLeadAskPort = (messages: readonly Readonly<{ role: 'system' | 'user'; content: string }>[]) =>
  Promise<Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; code: string }>>

export type MonkeyLeadUpsert = (input: MonkeyHandoffWriteRecord) => Promise<MonkeyHandoffRecord>
export type MonkeyLeadLog = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

export type MonkeyLeadJudgeSummary = Readonly<{ judged: number; leads: number; skipped: number }>

const LEAD_REASON_FALLBACK = '可能影响价格交易'

function poolSymbols(): readonly string[] {
  return MONKEY_HANDOFF_INSTRUMENT_POOL.map((entry) => entry.symbol)
}

function instrumentsOf(symbols: readonly string[]): readonly MonkeyHandoffInstrument[] {
  const out: MonkeyHandoffInstrument[] = []
  for (const raw of symbols) {
    const symbol = raw.trim().toUpperCase()
    if (symbol.length === 0) continue
    const entry = MONKEY_HANDOFF_INSTRUMENT_POOL.find((candidate) => candidate.symbol === symbol)
    if (entry !== undefined && !out.some((existing) => existing.symbol === entry.symbol)) out.push(entry)
  }
  return Object.freeze(out)
}

function isoOr(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback
}

/** 热点话题 → lead 写入（`hot:<slug>`）。 */
export function buildHotTopicLeadWrite(input: Readonly<{
  topic: SquareHotTopicTopicState
  capturedAt: string
  answer: MonkeyLeadAnswer
  now: string
}>): LeadHandoffWrite {
  const { topic, answer } = input
  return {
    handoffId: `hot:${topic.slug}`,
    handoffKind: 'lead',
    title: topic.topicTag,
    subject: topic.topicTag,
    sourceKind: 'hot-topic',
    sourceRef: {
      topicTag: topic.topicTag,
      topicUrl: topic.topicUrl,
      rank: topic.rank,
      ...(topic.discussingCount === undefined ? {} : { discussingCount: topic.discussingCount }),
      capturedAt: isoOr(input.capturedAt, input.now)
    },
    reason: answer.reason ?? LEAD_REASON_FALLBACK,
    firstSeenAt: isoOr(topic.firstSeenAt, input.now),
    dataCutoff: isoOr(input.capturedAt, input.now),
    affectedInstruments: instrumentsOf(answer.affectedSymbols),
    gaps: answer.gaps
  }
}

/** 博主帖 → lead 写入（`x-post:<statusId>`）。 */
export function buildBloggerPostLeadWrite(input: Readonly<{
  post: BloggerPostView
  answer: MonkeyLeadAnswer
  judgedAt: string
}>): LeadHandoffWrite {
  const { post, answer } = input
  const oneLine = post.text.replace(/\s+/gu, ' ').trim()
  const summary = oneLine.length > 60 ? `${oneLine.slice(0, 60)}…` : oneLine
  return {
    handoffId: `x-post:${post.id}`,
    handoffKind: 'lead',
    title: summary.length > 0 ? `@${post.handle}：${summary}` : `@${post.handle} 的观点帖`,
    subject: `@${post.handle}`,
    sourceKind: 'x-post',
    sourceRef: {
      handle: `@${post.handle}`,
      postId: post.id,
      url: post.url,
      postedAt: isoOr(post.postedAt, input.judgedAt)
    },
    reason: answer.reason ?? LEAD_REASON_FALLBACK,
    firstSeenAt: isoOr(post.postedAt, input.judgedAt),
    dataCutoff: input.judgedAt,
    affectedInstruments: instrumentsOf(answer.affectedSymbols),
    gaps: answer.gaps,
    ...(oneLine.length === 0 ? {} : { fact: post.text.slice(0, 600) })
  }
}

/** 热点讨论数是否较上次判定翻倍（内容变化才重判；没变化不重复交）。 */
function discussionChanged(previousSig: string, discussingCount: number | undefined): boolean {
  if (discussingCount === undefined) return false
  const match = /^discussing=(\d+)$/u.exec(previousSig)
  const previous = match === null ? undefined : Number(match[1])
  return previous !== undefined && previous > 0 && discussingCount >= previous * 2
}

/**
 * 热点 lead 判定：对传入的「当前在榜」话题逐个判一次（调用方负责筛出在榜话题）。
 * 每话题：没判过 → 问；判过且讨论数未翻倍 → 跳过；判过且讨论数翻倍 → 重判并更新同一 `hot:<slug>`。
 */
export async function judgeHotTopicLeads(input: Readonly<{
  topics: readonly SquareHotTopicTopicState[]
  capturedAt: string
  ask: MonkeyLeadAskPort
  store: MonkeyLeadJudgmentStore
  upsertHandoff: MonkeyLeadUpsert
  now: () => string
  log?: MonkeyLeadLog
}>): Promise<MonkeyLeadJudgeSummary> {
  const pool = poolSymbols()
  let judged = 0
  let leads = 0
  let skipped = 0
  for (const topic of input.topics) {
    // 只有 marketInfo === true 才判 lead：false（教程/活动/新手科普）与未判都不判、不交辰龙（产品 2026-12-24）。
    if (marketInfoOfClassification(topic.classificationJson) !== true) {
      skipped += 1
      continue
    }
    const key = `hot:${topic.slug}`
    const sig = `discussing=${topic.discussingCount ?? ''}`
    const existing = input.store.get(key)
    if (existing !== undefined && (existing.contentSig === sig || !discussionChanged(existing.contentSig, topic.discussingCount))) {
      skipped += 1
      continue
    }
    const nowIso = input.now()
    const context = [
      `话题：${topic.topicTag}`,
      `链接：${topic.topicUrl}`,
      `排名：${topic.rank}`,
      `浏览数（页面热度读数）：${topic.discussingCount === undefined ? '未给出' : String(topic.discussingCount)}`,
      `抓取时刻（UTC）：${isoOr(input.capturedAt, nowIso)}`
    ]
    const result = await input.ask([{ role: 'user', content: monkeyLeadQuestion({ context, pool }) }])
    if (!result.ok) {
      input.log?.('warn', 'Monkey lead hot topic', { key, state: 'failed', code: result.code })
      continue
    }
    const answer = parseMonkeyLeadAnswer(result.text, pool)
    if (answer === undefined) {
      input.log?.('warn', 'Monkey lead hot topic', { key, state: 'unparsed' })
      continue
    }
    if (answer.affects) {
      try {
        await input.upsertHandoff(buildHotTopicLeadWrite({ topic, capturedAt: input.capturedAt, answer, now: nowIso }))
        leads += 1
      } catch (error) {
        input.log?.('warn', 'Monkey lead hot topic', {
          key, state: 'handoff-write-failed', reason: error instanceof Error ? error.message.slice(0, 120) : 'Error'
        })
        continue
      }
    }
    input.store.record({
      key,
      contentSig: sig,
      affects: answer.affects,
      ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      affectedSymbols: answer.affectedSymbols,
      gaps: answer.gaps,
      judgedAt: nowIso
    })
    judged += 1
  }
  if (judged > 0 || skipped > 0) {
    input.log?.('info', 'Monkey lead hot topics', { judged, leads, skipped })
  }
  return { judged, leads, skipped }
}

/**
 * 博主帖 lead 判定：每帖只判一次（判过即跳过，含「不影响」的负结果）；可能影响写 `x-post:<statusId>`。
 * 文本读不到（textState='unreadable'）的帖子不判、不写记录。
 */
export async function judgeBloggerPostLeads(input: Readonly<{
  feed: BloggerFeedView
  ask: MonkeyLeadAskPort
  store: MonkeyLeadJudgmentStore
  upsertHandoff: MonkeyLeadUpsert
  now: () => string
  log?: MonkeyLeadLog
}>): Promise<MonkeyLeadJudgeSummary> {
  if (input.feed.state !== 'available') return { judged: 0, leads: 0, skipped: 0 }
  const pool = poolSymbols()
  let judged = 0
  let leads = 0
  let skipped = 0
  for (const post of input.feed.items) {
    const key = `x-post:${post.id}`
    if (input.store.get(key) !== undefined) {
      skipped += 1
      continue
    }
    if (post.textState !== 'available' || post.text.trim().length === 0) continue
    const nowIso = input.now()
    const context = [
      `博主：@${post.handle}`,
      `发布时间（UTC）：${isoOr(post.postedAt, nowIso)}`,
      `原帖链接：${post.url}`,
      `帖子正文：\n${post.text.slice(0, 2000)}`
    ]
    const result = await input.ask([{ role: 'user', content: monkeyLeadQuestion({ context, pool }) }])
    if (!result.ok) {
      input.log?.('warn', 'Monkey lead blogger post', { key, state: 'failed', code: result.code })
      continue
    }
    const answer = parseMonkeyLeadAnswer(result.text, pool)
    if (answer === undefined) {
      input.log?.('warn', 'Monkey lead blogger post', { key, state: 'unparsed' })
      continue
    }
    if (answer.affects) {
      try {
        await input.upsertHandoff(buildBloggerPostLeadWrite({ post, answer, judgedAt: nowIso }))
        leads += 1
      } catch (error) {
        input.log?.('warn', 'Monkey lead blogger post', {
          key, state: 'handoff-write-failed', reason: error instanceof Error ? error.message.slice(0, 120) : 'Error'
        })
        continue
      }
    }
    input.store.record({
      key,
      contentSig: post.id,
      affects: answer.affects,
      ...(answer.reason === undefined ? {} : { reason: answer.reason }),
      affectedSymbols: answer.affectedSymbols,
      gaps: answer.gaps,
      judgedAt: nowIso
    })
    judged += 1
  }
  if (judged > 0 || skipped > 0) {
    input.log?.('info', 'Monkey lead blogger posts', { judged, leads, skipped })
  }
  return { judged, leads, skipped }
}
