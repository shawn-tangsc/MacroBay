import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '@products/market-intelligence/catalogs/notificationEventKeys'
import { analysisTriggerSourcePolicy } from './analysisTriggerSourcePolicy'
import { triggerOriginOf } from '@capabilities/briefing/browser'
import {
  analysisConclusionPushPolicy,
  buildAnalysisConclusionRequest,
  type AnalysisPushLanguage, firstSentenceLengthOf } from './analysisConclusionPush'
import { analysisConclusionPushesPhone } from '@platform/ai/analysis-run/run/conclusionPushQuota'

/**
 * AI 分析结论推送（N12）的**出站层**：判定层给的结论翻成一次提交。
 *
 * 只在这一个地方拼请求：提交点只有一个（`analysisOrchestrator` 写入记录之后），句子、去重分量、
 * 「只进中心」的收窄值都在这里一次算清。它不读库、不判平台开关、失败不影响这次运行。
 *
 * 「手机那一档」用平台提交契约里的 `narrowedDisruptionLevels` 控制（只能收窄、`center` 不可排除）：
 * 同向时传 `['center']`，于是这条提交只落中心、不排手机；反向时不传，就按批准表全档（含 `channel`）。
 */

export type AnalysisConclusionNotice = Readonly<{
  runId: string
  triggerKey: string
  /** 这一版的统计截止（快照的 asOf）：去重键的第二个分量。 */
  cutoff: string
  /**
   * 去重桶：原因码 + 事件（`severity-confirmed:mi-eg-…`）。同日计数与平台去重键都用它，
   * 所以不同事件各算一次、同一条事件重复触发仍被合并。
   */
  bucket: string
  /**
   * 运行行自己的模块 id（`AnalysisRun.moduleId`）。标题的来源分类只看它；
   * 历史行为 null，标题落「来源未知」——不按键里那段反推。
   */
  moduleId?: string | null
  summary: string
  conclusionDirection: 'bullish' | 'bearish' | 'range' | 'undecided' | 'mixed'
  /** 盘口的两段动作（避免／建议）：手机推送要给读者「该干什么」，读数留在详情。 */
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
  /** 正文四段（结论/论据/判断/操作建议）：与时间轴同一份，推送不再另拼一套。 */
  narrativeSections?: readonly string[]
  /** 读数触发时那句「刚刚触发」的依据（规则、数据日、读数、修订/补跑）。 */
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
  /**
   * 这条推送是哪个角色发的（手机「回复这条」要靠它落到那个角色）。
   * 取不到就不传——平台契约里它可选，缺了照常发；`analysisSourceAgent.ts` 是唯一判据。
   */
  sourceAgentId?: string
  /**
   * 这条推送对应的**素材 id**（`item-<source>:<id>`）：2026-12-14 起作为结构化字段交给通知记录，
   * 读者在手机回复这条推送时，下游按它回取原文与判读，不再从正文里认「素材 id：」那行。
   * 拿不到就不传（市场线多数没有单条素材）。
   */
  itemId?: string
  occurredAt: string
  /**
   * 这一条推送的正文**按语言给好**（舆情解读五段模板的渲染结果）。
   *
   * 给了就用它，不再用 `summary` 包出来的那份——模板是唯一实现（用户 2026-12-07），
   * 推送侧再拼一次就是第二份文案。
   */
  bodyByLanguage?: Readonly<Record<AnalysisPushLanguage, string>>
}>

export type AnalysisConclusionNotifierDeps = Readonly<{
  submit: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  now: () => string
  /** 读者时区：日界按它算。 */
  timeZone: () => string
  /**
   * 诊断出口（可选）。首句超过提示词要求的 60 字时记一条**不拒收**的留痕：
   * 正文照全给，这条只用来事后核「模型有没有遵守写法约束」。
   */
  log?: (entry: Readonly<{
    marker: string
    runId: string
    firstSentenceLength?: number
    stage?: string
    reason?: string
    error?: string
  }>) => void
}>

/** 读者时区的「今天」：`YYYY-MM-DD`，只用来给计数分桶，不参与任何显示。 */
export function analysisPushDayOf(now: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
  } catch {
    return now.slice(0, 10)
  }
}

/**
 * 一次推送的结局，**作为返回值交给调用方落库**（2026-12-09）：光写日志答不了「昨晚那条为什么没响」。
 * `reason` 只在跳过/失败时有：跳过是哪一个闸，失败是哪一类错。
 */
export type AnalysisConclusionPushOutcome = Readonly<{ state: 'pushed' } | { state: 'skipped'; reason: string } | { state: 'failed'; reason: string }>

export function createAnalysisConclusionNotifier(deps: AnalysisConclusionNotifierDeps): (notice: AnalysisConclusionNotice) => Promise<AnalysisConclusionPushOutcome> {
  const counts = new Map<string, { day: string; module: number; byBucket: Map<string, number> }>()
  const bucketOf = (now: string, timeZone: string) => {
    const day = analysisPushDayOf(now, timeZone)
    const existing = counts.get(day)
    if (existing !== undefined) return existing
    // 换日：观测的「今天已经报过」也跟着清空，否则第二天同一个模块不再报。
    volumeAnomalyLogged.clear()
    const fresh = { day, module: 0, byBucket: new Map<string, number>() }
    counts.set(day, fresh)
    return fresh
  }
  const log = deps.log ?? ((entry) => console.log(JSON.stringify(entry)))
  /** 当天已报过观测的模块：一天每模块一条，不刷屏（跨天跟着 `counts` 换日一起清）。 */
  const volumeAnomalyLogged = new Set<string>()
  return async (notice) => {
    // 缺内容不是截断（2026-12-02 用户「AI 返回多少就推多少」的极端保底）：模型没给正文时
    // 不该只把一行方向词推上手机，也不该静默——留一条具名 skip，能按 run 反查到。
    if (notice.summary.trim().length === 0) {
      log({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: notice.runId, stage: 'content', reason: 'empty-summary' })
      return { state: 'skipped', reason: 'empty-summary' }
    }
    try {
      const now = deps.now()
      const timeZone = deps.timeZone()
      const dayCounts = bucketOf(now, timeZone)
      const sentToday = { byBucket: dayCounts.byBucket.get(notice.bucket) ?? 0, module: dayCounts.module }
      // 达门槛就全档提交；只有配额用尽才收窄到中心（2026-12-01 去掉「同向收窄」）。
      // `now` 用**这一条自己的时钟**（不是墙上时间）：额度观察窗按同一条时刻判，测试与回退都能钉。
      const delivery = analysisConclusionPushesPhone({ sentToday, now }, analysisConclusionPushPolicy.perBucketDailyLimit)
      // 只剩一种写法诊断：>60 字说明模型没守提示词里的首句长度，正文照**全**给（不截、不拒收）。
      // 2026-12-02 用户「AI 返回多少就推多少」之后，代码里已没有截断，也就不再有「撞远界」这个码。
      const firstSentenceLength = firstSentenceLengthOf(notice.summary)
      if (firstSentenceLength > 60) {
        log?.({ marker: 'MI_ANALYSIS_FIRST_SENTENCE_LONG', runId: notice.runId, firstSentenceLength })
      }
      const centerOnly = delivery.centerOnly
      // 只进中心不是失败，但它解释了「为什么手机没响」，必须能查：写清是哪个配额。
      if (centerOnly) {
        log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: notice.runId, stage: 'delivery',
          reason: delivery.reason ?? 'center-only' })
      }
      // 请求由**共用构造器**拼：手动发送那条也走它，两条路径只差去重分量与收窄。
      const request: NotificationSubmitRequest = {
        // 事件 id 写在提交点：生产者门禁只认能静态看见的形态（常量成员、字面量、封闭表查表）。
        eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.analysisConclusion,
        // 谁发的：手机上回复这条推送要落到那个角色。取不到就不传，不编一个名字。
        ...(notice.sourceAgentId === undefined ? {} : { sourceAgentId: notice.sourceAgentId }),
        // 哪条素材：手机上回复这条要按它取原文（2026-12-14 结构化，不再靠正文那行字）。
        ...(notice.itemId === undefined ? {} : { sourceItemId: notice.itemId }),
        ...buildAnalysisConclusionRequest({
          summary: notice.summary,
          ...(notice.bodyByLanguage === undefined ? {} : { bodyByLanguage: notice.bodyByLanguage }),
          ...(notice.sessionPlan === undefined ? {} : { sessionPlan: notice.sessionPlan }),
          ...(notice.narrativeSections === undefined ? {} : { narrativeSections: notice.narrativeSections }),
          ...(notice.trigger === undefined ? {} : { trigger: notice.trigger }),
          direction: notice.conclusionDirection,
          // 标题按这次运行的来源取（一处判据在 `triggerOriginOf`）；认不出写「来源未知」。
          originCategory: triggerOriginOf({
            triggerKey: notice.triggerKey,
            moduleId: (notice.moduleId ?? null) as never
          })?.category,
          // 标题开头的徽记与干支名按这次运行的模块取；没有模块归属就落「来源未知」那枚。
          originModuleId: notice.moduleId ?? null,
          // 真实触发键：与事件声明里的 `{triggerKey}` 同名，去重键才展得开。
          triggerKey: notice.triggerKey,
          cutoff: notice.cutoff,
          occurredAt: notice.occurredAt,
          // 同向：收窄到中心，手机不响。`center` 平台必达，所以这里传的就是「只剩中心」。
          centerOnly
        })
      }
      const outcome = await deps.submit(request)
      /**
       * **提交被接受才算推了**（2026-12-09 真机）：此前这里无条件记 `pushed`，于是
       * `merged` / `collapsed`（当日额度用完、冷却、去重命中）都写着 pushed——
       * 手机上一条没响，账上却说推了，17 条结论折进同一条记录也没人看得出。
       *
       * 三档分开记，`mergedBy` 原样带出来（平台 2026-12-09 补了这个字段）：
       * `dedupe-key-matched` 是同一件事又来一次；`daily-limit-reached` / `minimum-gap-active`
       * 是额度或冷却把这条折进今天最后一条同事件记录——读者「收不到新的一条」正是这两支。
       */
      if (outcome.kind !== 'accepted') {
        const mergedBy = outcome.kind === 'merged' ? (outcome.mergedBy ?? 'dedupe-key-matched') : outcome.kind
        log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_SKIPPED', runId: notice.runId, stage: 'platform', reason: mergedBy })
        // 折进去的那一次**没有新投递**，但事件确实发生了：额度计数照记（平台也记了 occ）。
        return { state: 'skipped' as const, reason: mergedBy }
      }
      // 推成了也要留一行：此前成功路径**一条记录都没有**，于是「推了」与「没推也没留原因」
      // 在日志里长得一模一样，用户报「没收到」时查不出到底发生了哪种。
      log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSHED', runId: notice.runId, stage: 'submit', reason: centerOnly ? 'center-only' : 'push' })
      dayCounts.module += 1
      dayCounts.byBucket.set(notice.bucket, (dayCounts.byBucket.get(notice.bucket) ?? 0) + 1)
      // **只告警不拦截**（用户 2026-12-09 点头）：投递**之后**记一笔，判断发生在已经推成之后，
      // 所以它不可能少推、挡推、或把某条收窄到中心。一天每模块最多一条。
      // 它与「额度」是两件事：频道日额度已撤（manifest 不再声明 `dailyLimit`），这条只是让人看一眼。
      if (dayCounts.module >= analysisConclusionPushPolicy.volumeAnomalyThreshold && !volumeAnomalyLogged.has(notice.moduleId ?? '')) {
        volumeAnomalyLogged.add(notice.moduleId ?? '')
        // 走裸 console 而不是 `log`：那个口的字段是闭集（marker/runId/stage/reason/error），
        // 这条要带 moduleId/date/count/threshold 四个数——为它改共享类型不划算。
        console.log(JSON.stringify({
          marker: 'mi.push.volume-anomaly', moduleId: notice.moduleId ?? 'unknown', date: dayCounts.day,
          count: dayCounts.module, threshold: analysisConclusionPushPolicy.volumeAnomalyThreshold
        }))
      }
      return { state: 'pushed' as const }
    } catch (error) {
      // 通知是记录的附加物：发不出去不许把一次成功的分析变成失败。
      // 但**不许沉默**：2026-12-01 用户报「又没推送」时，这段 `catch {}` 让库里和日志里都查不到原因。
      log?.({ marker: 'MI_ANALYSIS_CONCLUSION_PUSH_FAILED', runId: notice.runId, stage: 'notifier',
        error: error instanceof Error ? `${error.name}:${error.message}` : String(error) })
      return { state: 'failed', reason: error instanceof Error ? `${error.name}:${error.message}` : String(error) }
    }
  }
}
