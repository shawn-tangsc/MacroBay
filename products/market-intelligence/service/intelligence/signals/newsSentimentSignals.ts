import type { ModuleSignal } from '../../../contracts/moduleSignal'
import { moduleSignalPolicy, signalTriggerKey } from '../../../contracts/moduleSignal'
import { tierOf } from '../../../contracts/newsSentimentTiers'
import type { SignalWithWindow } from '../../../contracts/moduleSignalEvidence'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { decideNewsSentimentTrigger, newsSentimentDedupeKey, newsSentimentTriggerPolicy } from '../analysis/newsSentimentTriggerPolicy'
import { withRuleWindow, type ModuleSignalQuery } from './moduleSignalQuery'

/**
 * 重点舆情这条腿：把「强到值得分析」的新闻变成一条模块信号。
 *
 * 它只做三件事——读最近 **3 小时**（补跑窗口，2026-12-02）的判定、按判据筛出该跑的那些、
 * 把每条说成同一种信号形状。主路是事件驱动（判定落库即排），这里只负责捞漏与补跑。
 * **不建组、不写账本、不入队**：那些是 `requestSignalAnalysis` 的职责（先写行、后入队、
 * 失败翻行），这里再写一遍就是两个写入方。
 *
 * 去重键用**归并键**（`story:<日期>:<条目>`），不用条目 id：同一条新闻重新评分换了 `itemId`，
 * 讲的是同一件事；用条目 id 去重，同一件事会被判第二遍、第三遍。
 */

/** 一次读取的硬上限，与 `listLatestSentiment` 的上限一致。 */
/**
 * 一次读取的行数上限：这是**读窗口**的技术上限（`listLatestSentiment` 一次最多 500 行），
 * 不是分析额度——2026-12-09 放开额度时不放开它，否则一次扫描可能把整库读进内存。
 */
export const NEWS_SENTIMENT_SCAN_LIMIT = 500

/** 判定窗口：与触发判据的时新闸同一个数——读得比它宽，多读的都是注定要被丢掉的行。 */
export const NEWS_SENTIMENT_SCAN_WINDOW_MS = newsSentimentTriggerPolicy.freshnessWindowMs

/** 信号按 15 分钟一桶（与盘口 tick 同一个粒度），窗口数由上面的毫秒数算出来，不写第二个 96。 */
const NEWS_SENTIMENT_BUCKET_MS = 15 * 60 * 1_000
const NEWS_SENTIMENT_WINDOW_BUCKETS = NEWS_SENTIMENT_SCAN_WINDOW_MS / NEWS_SENTIMENT_BUCKET_MS

export type RecentNewsSentimentRead = (input: Readonly<{ from: string; to: string; limit: number }>) => readonly NewsSentimentRecord[]

export function createNewsSentimentSignalQuery(deps: Readonly<{
  /**
   * 按发布时间窗口读最近判定（每条目取最新一次评分）。
   *
   * 读不到就让它抛：挂载点会把一条腿的异常记成 `unavailable` 并继续跑别的腿——**静默返回空**
   * 会把「读失败」画成「市场很安静」，那正是要防的形状。
   */
  readRecent: RecentNewsSentimentRead
  /** 自动分析启用时刻（冷启动闸的基准）；`undefined` 表示还没启用。 */
  readBaseline: () => string | undefined
}>): ModuleSignalQuery {
  return {
    async query({ asOf }) {
      const to = Date.parse(asOf)
      if (!Number.isFinite(to)) return []
      const from = new Date(to - NEWS_SENTIMENT_SCAN_WINDOW_MS).toISOString()
      const records = deps.readRecent({ from, to: asOf, limit: NEWS_SENTIMENT_SCAN_LIMIT })
      // 满 500 行 = 没读全。按已读到的照常判（宁可少跑一条，也不许把「没读全」当成「都读了」），
      // 但要把这件事说出来：读数被截断时，时间轴上的「为什么没跑」才算有答案。
      if (records.length >= NEWS_SENTIMENT_SCAN_LIMIT) {
        console.warn('[signals] news-sentiment scan reached the 500-row cap; the window is not fully read')
      }
      const enabledAt = deps.readBaseline()
      const triggerKey = signalTriggerKey(newsSentimentTriggerPolicy.moduleId, newsSentimentTriggerPolicy.ruleId)
      if (triggerKey === undefined) return []
      const signals: ModuleSignal[] = []
      // **一天只放行 N 条**（2026-12-09 用户：频道额度撤掉，各模块自己的闸留着）。
      // 按 UTC 日计、只在自动这条路上；被挡的条目仍在列表里，读者可手动按条解读（免闸）。
      const dayOf = (value: string): string => value.slice(0, 10)
      const today = dayOf(asOf)
      let eligibleToday = 0
      for (const record of records) {
        const signal = newsSentimentSignalOf(record, { asOf, enabledAt })
        if (signal === undefined) continue
        // 只数**今天发布**的那批：昨天的行不算进今天的额度。
        if (dayOf(record.publishedAt ?? '') !== today) {
          signals.push(signal)
          continue
        }
        if (eligibleToday >= newsSentimentTriggerPolicy.dailyEligibleLimit) continue
        eligibleToday += 1
        signals.push(signal)
      }
      // 判定窗口固定 24 小时：牌子说的是「现在怎么样」，不跟卡片页签走。
      return withRuleWindow(signals, NEWS_SENTIMENT_WINDOW_BUCKETS)
    }
  }
}

/**
 * 一条判定 → 一条模块信号。**判据与形状只在这里**：15 分钟扫描与「判定落库即排」
 * （2026-12-02 事件驱动）共用同一份，谁也不许再抄一遍 strength 边界。
 *
 * 不够格、或解不出去重键时返回 `undefined`——那是「不该排」，不是「读不到」。
 */
export function newsSentimentSignalOf(
  record: NewsSentimentRecord,
  input: Readonly<{ asOf: string; enabledAt: string | undefined }>
): ModuleSignal | undefined {
  // 判据只走策略那一份：这里若自己比 strength，就是第二份边界。
  if (decideNewsSentimentTrigger({ record, asOf: input.asOf, enabledAt: input.enabledAt }).decision !== 'queued') return undefined
  const dedupeKey = newsSentimentDedupeKey(record)
  if (dedupeKey === undefined) return undefined
  return {
    version: moduleSignalPolicy.version,
    moduleId: newsSentimentTriggerPolicy.moduleId,
    ruleId: newsSentimentTriggerPolicy.ruleId,
    // 一条新闻可以没有标的：`news-sentiment` 不在 singleAssetModules 里，`null` 是合法值。
    asset: null,
    // 严重度也读档位，不读分数：4 档以上是「可能改变趋势」，其余是「影响一类资产」。
    severity: tierOf(record.strength) === 'high' ? 'high' : 'medium',
    observedAt: record.publishedAt,
    cadence: { kind: 'intraday', bucketMs: NEWS_SENTIMENT_BUCKET_MS },
    values: { strength: record.strength },
    dedupeKey,
    readiness: 'available',
    triggerOwner: 'module-signal'
  }
}

/** 单条信号的窗口（事件驱动那条路只排一条，窗口仍按 24 小时算，与扫描同一份）。 */
export function newsSentimentSignalWindow(signal: ModuleSignal): readonly SignalWithWindow[] {
  return withRuleWindow([signal], NEWS_SENTIMENT_WINDOW_BUCKETS)
}
