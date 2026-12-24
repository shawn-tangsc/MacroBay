import { moduleSignalContract, signalTriggerKey, type ModuleSignal } from '@capabilities/shared-contracts'
import { deservesPush } from './newsSentimentMagnitude'
import type { SignalWithWindow } from '@capabilities/shared-contracts'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import { newsSentimentDedupeKey, newsSentimentEscalationDedupeKey, newsSentimentTriggerPolicy, type NewsSentimentEscalationRow } from './newsSentimentTriggerPolicy'
import { withRuleWindow, type ModuleSignalQuery } from '@capabilities/shared-contracts'

/**
 * 重点舆情这条腿：把最新新闻变成模块信号（2026-12-16 起：每条新新闻都交给申猴）。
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

/**
 * 一次扫描最多读几条待升级行。
 *
 * 与判定行同一个口径：这是**读窗口的技术上限**，不是分析额度——放开额度不放开它。实测一天 1 条，
 * 50 已经远大于真实量，超了也该先看是不是升级侧在反复写。
 */
export const NEWS_SENTIMENT_ESCALATION_READ_LIMIT = 50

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
  /**
   * 待升级表里还没处理的行（正文缺失 → 升申猴）。**缺省 = 这条腿不存在**（headless 与旧装配）。
   *
   * 读不到就让它抛，与 `readRecent` 同一条规矩：静默返回空会把「读失败」画成「没有待升级」。
   */
  readEscalations?: (limit: number) => readonly NewsSentimentEscalationRow[]
}>): ModuleSignalQuery<'news-sentiment'> {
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
      const signals: ModuleSignal<'news-sentiment'>[] = []
      // **不设次数上限**（用户 2026-12-09）。2026-12-16 起不再用本地深度/量级/归并键筛内容：
      // 每条模型判定的新闻都出信号，只保留时新与冷启动两道时间闸（由 `newsSentimentSignalOf` 判）；
      // 没有归并键的条目退回条目级去重键。
      for (const record of records) {
        const signal = newsSentimentSignalOf(record, { asOf, enabledAt })
        if (signal === undefined) continue
        signals.push(signal)
      }
      // 第二条升级路径：正文缺失的条目（用户 2026-12-10「正文没抓到的，直接上升到申猴」）。
      // 这些条目在 `news_sentiment` 里**没有行**，所以它们从来不是上面那个循环的一部分。
      // 待升级表存在性由接线决定；没接（`readEscalations` 缺省）就等于这条腿不存在。
      // 不在这里判时新/冷启动：判据在模块闸，拒绝也要落账本行（2026-12-11）。
      for (const row of deps.readEscalations?.(NEWS_SENTIMENT_ESCALATION_READ_LIMIT) ?? []) {
        signals.push(newsSentimentEscalationSignalOf(row))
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
/** 标题：优先中文译文（读者看到的就是它），没有就原文；都空就是「拿不到」。 */
function labelOf(record: NewsSentimentRecord): string | undefined {
  const title = (record.titleZh ?? record.title ?? '').trim()
  return title.length === 0 ? undefined : title
}

/** 一句话概括：方向 · 强度 + 标题；标题拿不到就只写判断，不编内容。 */
function summaryOf(record: NewsSentimentRecord): string | undefined {
  const polarity = record.polarity === 'bullish' ? '偏多' : record.polarity === 'bearish' ? '偏空' : record.polarity === 'mixed' ? '混合' : '中性'
  const label = labelOf(record)
  const strength = typeof record.strength === 'number' ? ` · 强度 ${record.strength}/5` : ''
  const head = `${polarity}${strength}`
  return label === undefined ? head : `${head} · ${label.slice(0, 60)}`
}

export function newsSentimentSignalOf(
  record: NewsSentimentRecord,
  input: Readonly<{ asOf: string; enabledAt: string | undefined }>
): ModuleSignal<'news-sentiment'> | undefined {
  // 静默转显式（r57 P0，2026-12-25）：时新/冷启动/规则闸由模块闸 `decideNewsSentimentRun` 判，
  // 拒绝也落一行 skipped 账本（不再在这里提前返回 undefined 让 stale 新闻无账本无终态）。
  // 这里只保留「谁判的」与「能不能算出 dedupeKey」两条形状判据。
  if (record.engine !== 'model') return undefined
  const dedupeKey = newsSentimentDedupeKey(record)
  if (dedupeKey === undefined) return undefined
  const values: Record<string, number> = {
    ...(typeof record.strength === 'number' ? { strength: record.strength } : {}),
    ...(record.impactGrade?.magnitude === undefined ? {} : { magnitude: record.impactGrade.magnitude })
  }
  // 本地只做翻译后，准入记录没有 strength / magnitude；账本证据仍要求至少一个数字读数
  // （`moduleSignalEvidence.isValues`）。没有可报的读数时写发布距今天数，不让整条信号被拒。
  if (Object.keys(values).length === 0) {
    const publishedMs = Date.parse(record.publishedAt)
    const asOfMs = Date.parse(input.asOf)
    values.dueOffsetMinutes = Number.isFinite(publishedMs) && Number.isFinite(asOfMs)
      ? Math.max(0, Math.round((asOfMs - publishedMs) / 60_000))
      : 0
  }
  return {
    version: moduleSignalContract.version,
    moduleId: newsSentimentTriggerPolicy.moduleId,
    ruleId: newsSentimentTriggerPolicy.ruleId,
    // 一条新闻可以没有标的：`news-sentiment` 不在 singleAssetModules 里，`null` 是合法值。
    asset: null,
    // 严重度只影响信号的展示档与原因码：够「推手机」那一档（高或中敏感度）才算 high，其余 medium。
    // 推送另有自己的闸（自动推送看量级，手动按条解读不设量级门槛）。
    severity: deservesPush(record.impactGrade) ? 'high' : 'medium',
    observedAt: record.publishedAt,
    cadence: { kind: 'intraday', bucketMs: NEWS_SENTIMENT_BUCKET_MS },
    // 证据只收数字（`isValues`）。强度停写后不再保证有值：缺席就不写那个键，不拿 0 顶
    // （0 会被读成「很弱」）。能量到门槛就说明量级有值，所以入队的信号一定带 magnitude。
    values,
    dedupeKey,
    readiness: 'available',
    triggerOwner: 'module-signal',
    // 殿上要能读出「在解读哪条新闻」（2026-12-11）：标题优先中文译文，没有就用原文；
    // 概括写「方向 · 强度 + 标题」，给工作记录的两行摘要用（决策此刻还没有解读正文）。
    ...(labelOf(record) === undefined ? {} : { subjectLabel: labelOf(record)! }),
    ...(summaryOf(record) === undefined ? {} : { subjectSummary: summaryOf(record)! })
  }
}

/** 单条信号的窗口（事件驱动那条路只排一条，窗口仍按 24 小时算，与扫描同一份）。 */
export function newsSentimentSignalWindow(signal: ModuleSignal<'news-sentiment'>): readonly SignalWithWindow<'news-sentiment'>[] {
  return withRuleWindow([signal], NEWS_SENTIMENT_WINDOW_BUCKETS)
}

/**
 * 一条待升级行 → 一条模块信号（正文缺失那条路，2026-12-10）。
 *
 * **这里不做判定**（2026-12-11 改）：早先生产者就把超窗的行丢掉，结果是「拒绝」连一条账本行都不落
 * ——真库上是「4 行待升级、账本 0 条」，看不出到底走到了哪一步。现在生产者只把行变成信号；
 * 时新与冷启动由模块闸按这一行判（`decideNewsSentimentEscalation`），拒绝也会落一行 skipped。
 * 去重按条目（`item:<itemId>`），不要求归并键——理由见策略文件。
 */
export function newsSentimentEscalationSignalOf(row: NewsSentimentEscalationRow): ModuleSignal<'news-sentiment'> {
  return {
    version: moduleSignalContract.version,
    moduleId: newsSentimentTriggerPolicy.moduleId,
    ruleId: 'body-missing',
    asset: null,
    // 没有判定行就没有强度可读：这条的全部意义是「它该被深读，但我们没拿到正文」。
    severity: 'high',
    observedAt: row.publishedAt ?? row.createdAt,
    cadence: { kind: 'intraday', bucketMs: NEWS_SENTIMENT_BUCKET_MS },
    // 账本的证据形状**只收数字**，而且要求至少一项（`isValues` 的空对象会被判 shape-mismatch，
    // 真机就是这样被拒的）。这里放这条升级自己真实的数：正文多少字、升级过几次。
    // itemId 与失败码不进 values——它们已经在账本的 `change_hash`（`item:<id>`）与待升级表里。
    values: { bodyChars: row.bodyChars ?? 0, attempts: row.attempts ?? 1 },
    dedupeKey: newsSentimentEscalationDedupeKey(row.itemId),
    readiness: 'available',
    triggerOwner: 'module-signal'
  }
}
