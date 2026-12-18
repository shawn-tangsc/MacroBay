import type { NewsSentimentRecord } from '@capabilities/intelligence'

/**
 * 重点舆情什么时候自动跑一次申猴分析（2026-12-16 起：每一条新新闻都交给申猴）。
 *
 * 用户 2026-12-16 明确：本地小模型没有「值不值得深读」的判断能力，不要再用它的
 * `deep_read`（或量级）来筛；**新来的新闻一条就要处理一条**，但**历史新闻不补跑**。
 * 因此旧的四道内容闸（`deep_read`、量级门槛、正文缺失、归并键存在性）全部撤掉，只保留：
 *
 * 1. **谁判的**——仍只接受模型判定（`engine === 'model'`）。规则兜底行是历史脏数据，
 *    不得冒充模型判定触发分析；模型没判出来的条目本来也不会写成记录。
 * 2. **时新**——发布 3 小时内（补跑窗口，用户 2026-12-02）。主路是判定落库即排，
 *    这个窗口只管扫描捞漏；打开前积压的旧闻不会补跑。
 * 3. **冷启动**——不早于自动分析启用的时刻（2026-11-27 定）。这是「历史不要」的那道闸。
 * 4. **去重键**——优先用归并键（同一件事只跑一次）；挑不出实体的条目退回条目级
 *    `item:<itemId>`，不再因为没有归并键而丢掉（「来一条就要处理一条」）。
 *
 * 不设每日条数上限（用户 2026-12-09）。推送仍由 `analysisNewsPushGate` 单独收窄，
 * 手动按条解读的门槛由 `triggerKey = news.manual` 自己决定。
 */

export const newsSentimentTriggerPolicy = Object.freeze({
  version: 'marketAnalysisNewsSentimentTriggerPolicy.v1',
  /** 模块 id 与规则 id 合成触发键：`signal.<moduleId>.<ruleId>`（模块信号的键形）。 */
  moduleId: 'news-sentiment',
  ruleId: 'strong-story',
  // 自动分析的门槛改由 GDELT 的进列表门槛决定（用户 2026-12-13）：`entersList(impactGrade)`，
  // 即 `magnitude ≥ 3`。阈值只在 `newsSentimentMagnitude.NEWS_GATE_THRESHOLDS` 一处，
  // 这里**不许写 3/7/9**；旧「弱/中/强」三档（`strength`）已作废，不再读它。
  /**
   * 时新闸／补跑窗口：**只补最近 3 小时**（用户 2026-12-02：「补跑，最多只补跑3个小时内没跑成功的
   * 高重要性的」）。主路是事件驱动（判定落库即排），这个窗口事实上只管补跑与扫描捞漏：
   * 发布超过 3 小时的一律不补，也不静默——账本与卡片按 `sentiment-stale` 说清。
   */
  freshnessWindowMs: 3 * 60 * 60 * 1000
})

export const newsSentimentTriggerKey = `signal.${newsSentimentTriggerPolicy.moduleId}.${newsSentimentTriggerPolicy.ruleId}`

/**
 * 第二条升级路径的规则键：**正文缺失**（用户 2026-12-10：「正文没抓到的，直接上升到申猴」）。
 *
 * 为什么单独一个 ruleId 而不是复用 `strong-story`：这条链上没有判定行（评分侧故意不写），
 * 也就没有 `deep_read`、没有极性强度。共用同一个键，账本会把「模型判值得深读」和「我们连正文
 * 都没拿到」记成同一件事，读者与复盘都分不开。
 */
export const newsSentimentEscalationTriggerKey = `signal.${newsSentimentTriggerPolicy.moduleId}.body-missing`

/**
 * 升级路径的去重键：**按条目**（Chief 2026-12-10 拍 A）。
 *
 * 为什么不用 `storyKey`：正文缺失 → 不评分 → 模型没跑 → 没有实体 → 拼不出归并键。要求归并键就会
 * 让这条链整个跑不起来；而同事件漏并的代价在实测里很小（一天 1 条量级，同一 item 才会重复升级）。
 * `item:` 前缀让它与故事键不会撞。
 */
export function newsSentimentEscalationDedupeKey(itemId: string): string {
  return `item:${itemId}`
}

/**
 * 从去重键反解条目 id：`item:<itemId>`。
 *
 * 格式只有这一处知识——入队之后要靠它把待升级行标成已处理；两条各写一份 split，前缀一改就静默错。
 * 不像这个键形（别的模块信号、故事键）就返回 `undefined`：调用方据此跳过，不猜。
 */
export function itemIdOfEscalationDedupeKey(dedupeKey: string): string | undefined {
  const prefix = 'item:'
  if (!dedupeKey.startsWith(prefix)) return undefined
  const itemId = dedupeKey.slice(prefix.length)
  return itemId.length === 0 ? undefined : itemId
}

export type NewsSentimentEscalationRow = Readonly<{
  itemId: string
  /** 升级那一行记下的发布时间。**缺了不许拿 `createdAt` 冒充**（Chief 2026-12-10）。 */
  publishedAt?: string
  /** 写那一行的时刻（= 抓不到正文的那一刻），只用来判冷启动。 */
  createdAt: string
  /** 正文多少字（账本证据只收数字，这两项就是这条升级放进去的数）。 */
  bodyChars?: number
  /** 这条升级被写过几次。 */
  attempts?: number
}>

export type NewsSentimentEscalationDecision =
  | Readonly<{
    decision: 'queued'
    triggerKey: string
    dedupeKey: string
    reasonCode: 'escalated-body-missing'
    /** `time-unknown`：这一行没有可读的发布时间，按既定口径放行，但账本要写明。 */
    freshness: 'fresh' | 'time-unknown'
  }>
  | Readonly<{ decision: 'skipped'; reasonCode: 'sentiment-stale' | 'sentiment-before-enabled' }>

/**
 * 升级路径的判定：**时新与冷启动照旧**（Chief 2026-12-10：「不因为没正文就绕过时新」）。
 *
 * 三条口径写死在这里：
 * 1. 有规范 UTC 的 `publishedAt`：发布超过 3 小时 → `sentiment-stale`，不许因为「正文缺失」放行；
 * 2. `publishedAt` 读不出（字段没写、或不是规范 UTC）→ **放行**并标 `time-unknown`：
 *    拿不到时间不许把一条真的该升级的条目永久锁死；但账本里必须看出「这次是按缺时间放行的」；
 *    绝不拿 `createdAt` 冒充发布时间——那是「我们写这一行的时刻」，不是新闻发生的时刻。
 * 3. 冷启动用 `createdAt` 判：自动分析还没启用时写下的升级行不补跑。
 */
export function decideNewsSentimentEscalation(input: Readonly<{
  row: NewsSentimentEscalationRow
  asOf: string
  enabledAt: string | undefined
}>): NewsSentimentEscalationDecision {
  const { row, asOf, enabledAt } = input
  const dedupeKey = newsSentimentEscalationDedupeKey(row.itemId)
  if (enabledAt === undefined || !CANONICAL_UTC_MILLIS.test(enabledAt)) {
    return { decision: 'skipped', reasonCode: 'sentiment-before-enabled' }
  }
  const createdAt = Date.parse(row.createdAt)
  if (Number.isFinite(createdAt) && createdAt < Date.parse(enabledAt)) {
    return { decision: 'skipped', reasonCode: 'sentiment-before-enabled' }
  }
  const published = row.publishedAt !== undefined && CANONICAL_UTC_MILLIS.test(row.publishedAt)
    ? Date.parse(row.publishedAt)
    : Number.NaN
  if (!Number.isFinite(published)) {
    return { decision: 'queued', triggerKey: newsSentimentEscalationTriggerKey, dedupeKey, reasonCode: 'escalated-body-missing', freshness: 'time-unknown' }
  }
  if (published < Date.parse(enabledAt)) return { decision: 'skipped', reasonCode: 'sentiment-before-enabled' }
  const now = Date.parse(asOf)
  if (!Number.isFinite(now)) return { decision: 'queued', triggerKey: newsSentimentEscalationTriggerKey, dedupeKey, reasonCode: 'escalated-body-missing', freshness: 'time-unknown' }
  if (now - published > newsSentimentTriggerPolicy.freshnessWindowMs) {
    return { decision: 'skipped', reasonCode: 'sentiment-stale' }
  }
  return { decision: 'queued', triggerKey: newsSentimentEscalationTriggerKey, dedupeKey, reasonCode: 'escalated-body-missing', freshness: 'fresh' }
}


/** 不过闸的原因。每一个都对应一条具体能改的事，不用一个泛码代替。 */
export type NewsSentimentSkipReason =
  /** 规则引擎兜底的判定：可退回、可显示，但绝不触发推送/分析（用户 2026-11 定）。 */
  | 'sentiment-rules-engine'
  /** 旧口径（2026-12-16 前）的本地深读闸原因码，只留给历史账本显示，不再产生。 */
  | 'deep-read-declined'
  /** 旧口径的量级/归并键原因码：只留给历史账本显示，不再产生。 */
  | 'sentiment-below-magnitude'
  | 'sentiment-magnitude-absent'
  | 'sentiment-no-story-key'
  /** 发布超过补跑窗口（3 小时）：旧闻不再触发。 */
  | 'sentiment-stale'
  /** 早于自动分析启用的时刻：冷启动闸。 */
  | 'sentiment-before-enabled'
  /** 时间不是规范 UTC：读不出来就不猜。 */
  | 'sentiment-invalid-time'

export type NewsSentimentTriggerDecision =
  | Readonly<{ decision: 'queued'; triggerKey: string; storyKey: string; reasonCode: 'sentiment-story-strong' }>
  | Readonly<{ decision: 'skipped'; reasonCode: NewsSentimentSkipReason }>

/**
 * 判定只要这几个字段：谁判的、什么时候发的、有没有归并键（没有就用条目 id 兜底）。
 * 内容判断（deep_read、量级）不再参与准入（用户 2026-12-16）。
 */
export type NewsSentimentTriggerInput = Readonly<
  Pick<NewsSentimentRecord, 'engine' | 'storyKey' | 'publishedAt' | 'itemId'>
>

const CANONICAL_UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

/**
 * 判定这道闸。顺序即口径：先看是谁判的，再看量级，再看能不能归并，最后看时间。
 *
 * 顺序不是随意的：把「没有归并键」放在强度之后，读者拿到的原因是「不够强」而不是
 * 「这条新闻挑不出实体」——后者才是我们真正需要去修的东西。
 */
export function decideNewsSentimentTrigger(input: Readonly<{
  record: NewsSentimentTriggerInput
  asOf: string
  /** 自动分析启用的时刻；没有它就没有冷启动闸，一条都不跑。 */
  enabledAt: string | undefined
}>): NewsSentimentTriggerDecision {
  const { record, asOf, enabledAt } = input
  // **谁判的**，排在最前面（用户 2026-11 定）：规则兜底可以退回、可以显示，但不得触发推送/分析。
  if (record.engine !== 'model') return { decision: 'skipped', reasonCode: 'sentiment-rules-engine' }
  // 用户 2026-12-16：不再让本地小模型判断「值不值得深读」，也不再拿量级/归并键拦新新闻。
  if (!CANONICAL_UTC_MILLIS.test(record.publishedAt) || !CANONICAL_UTC_MILLIS.test(asOf)) {
    return { decision: 'skipped', reasonCode: 'sentiment-invalid-time' }
  }
  const published = Date.parse(record.publishedAt)
  const now = Date.parse(asOf)
  // 时新闸：3 小时内（恰好在边界上算新——边界不该由实现细节决定一条新闻的命运）。
  if (now - published > newsSentimentTriggerPolicy.freshnessWindowMs) {
    return { decision: 'skipped', reasonCode: 'sentiment-stale' }
  }
  // 冷启动闸：没有启用时刻就当作还没启用。宁可一条都不跑，也不在打开那一刻把积压的旧闻
  // 整批跑一遍——那几十次调用事后没有任何人能复核。
  if (enabledAt === undefined || !CANONICAL_UTC_MILLIS.test(enabledAt)) {
    return { decision: 'skipped', reasonCode: 'sentiment-before-enabled' }
  }
  if (published < Date.parse(enabledAt)) return { decision: 'skipped', reasonCode: 'sentiment-before-enabled' }
  // 去重键优先归并键；挑不出实体就用条目级键，保证「一条新闻也要处理」。
  const dedupeKey = newsSentimentDedupeKey(record)
  if (dedupeKey === undefined) return { decision: 'skipped', reasonCode: 'sentiment-no-story-key' }
  return { decision: 'queued', triggerKey: newsSentimentTriggerKey, storyKey: dedupeKey, reasonCode: 'sentiment-story-strong' }
}

/**
 * 去重键：同一件事只判一次。
 *
 * 用归并键本身，**不用条目 id**：一条新闻被重新评分会得到新的 `itemId` 时间戳，而它讲的是
 * 同一件事——用条目 id 去重，同一件事会被判第二遍、第三遍。
 */
/**
 * 「这条记录能不能自动分析」的合成判据：模型判定 + 有去重键（归并键或条目级兜底）。
 * 与 `decideNewsSentimentTrigger` 的非时间判据一致；时间窗与冷启动由后者另判。
 */
export function newsSentimentEligible(record: NewsSentimentTriggerInput): boolean {
  if (record.engine !== 'model') return false
  return newsSentimentDedupeKey(record) !== undefined
}

export function newsSentimentDedupeKey(record: NewsSentimentTriggerInput): string | undefined {
  const storyKey = record.storyKey?.trim() ?? ''
  if (storyKey.length > 0) return storyKey
  const itemId = (record.itemId ?? '').trim()
  return itemId.length > 0 ? `item:${itemId}` : undefined
}
