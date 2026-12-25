/**
 * 博主帖 → 内部 `lead` 判定接线（2026-12-24 晚补；用户 2026-12-25 纠正后只保留博主帖一路）。
 *
 * 口径（用户 2026-12-25）：辰龙只收舆情（新闻）lead；热点/博主帖不再进辰龙。热点 lead 判定
 * （`judgeHotTopicLeads` / `buildHotTopicLeadWrite`）已删除。博主帖的 `x-post:<statusId>` lead
 * 判定仍保留给每日摘要「博主观点」内部使用；`queryMonkeyHandoffLeads` 只返回 news lead，辰龙读不到。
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
import type { BloggerFeedView, BloggerPostView } from '../contracts/bloggerPosts'
import type { MonkeyLeadJudgmentStore } from '../store/monkeyLeadJudgmentStore'
import { monkeyLeadQuestion, parseMonkeyLeadAnswer, type MonkeyLeadAnswer } from './monkeyLeadQuestion'

export type MonkeyLeadAskPort = (messages: readonly Readonly<{ role: 'system' | 'user'; content: string }>[]) =>
  Promise<Readonly<{ ok: true; text: string }> | Readonly<{ ok: false; code: string }>>

export type MonkeyLeadUpsert = (input: MonkeyHandoffWriteRecord) => Promise<MonkeyHandoffRecord>
export type MonkeyLeadLog = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void

export type MonkeyLeadJudgeSummary = Readonly<{ judged: number; leads: number; skipped: number }>

const LEAD_REASON_FALLBACK = '可能影响价格交易'

/** #4 待判帖唯一判据：available 且非空正文、且尚未判过（含负结果）；供 judge 与前端判空共用。 */
export function bloggerLeadPostPending(
  post: BloggerPostView,
  store: Pick<MonkeyLeadJudgmentStore, 'get'>
): boolean {
  return post.textState === 'available'
    && post.text.trim() !== ''
    && store.get(`x-post:${post.id}`) === undefined
}

export function hasPendingBloggerLead(
  feed: BloggerFeedView,
  store: Pick<MonkeyLeadJudgmentStore, 'get'>
): boolean {
  return feed.state === 'available' && feed.items.some((post) => bloggerLeadPostPending(post, store))
}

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

/** 博主帖 → 内部 lead 写入（`x-post:<statusId>`；供每日摘要「博主观点」，不进辰龙读口）。 */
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
    if (!bloggerLeadPostPending(post, input.store)) continue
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
