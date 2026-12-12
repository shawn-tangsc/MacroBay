import { isAlertWorthy, meetsTierThreshold, tierOf, type NewsSentimentTierThreshold } from '../../../contracts/newsSentimentTiers'
import type { NewsSentimentDeepRead, NewsSentimentRecord } from '../schema/newsSentiment'

/**
 * 重点舆情什么时候自动跑一次分析（用户 2026-11-27 定）。
 *
 * 这条线在「自动触发收缩」时被整段删掉过，所以现在是**重新接上**，不是修一个坏掉的判断：
 * 没有开关可以打开，判据必须从零写清楚。下面是准入，全过才跑（**没有任何条数上限**）：
 *
 * 0. **升级闸读本地小模型的判断**（用户 2026-12-09：「让本地模型做大部分判断，过滤什么时候
 *    上升到申猴」）。模型说「不值得深读」就不上来；说「值得」就上来，此时**不再看强度**——
 *    强度衡量的是对市场的冲击，值不值得再花一次申猴是另一件事。模型没答出来（`unanswered`）
 *    或旧行没有这个字段时，回落到原来的强度判据：「没判」不是「判了不值得」。
 * 1. **回落时的强度门槛**——1–5 档里的第 4 档起（用户 2026-12-02 定：「AI 分析只分析高的」）。
 *    5 档是可能改变趋势的冲击，4 档直接影响资金流或供需；3 档只影响整体风险偏好或一类资产，
 *    不再自动分析（卡片照显、读者可手动按条解读），1–2 档是噪声。只在这个回落分支上生效。
 * 2. **有归并键**——没有 `storyKey` 说明这条新闻挑不出实体，它既不能与别的条目归并，
 *    也就无法回答「同一件事只判一次」，跑出来的结论没人能对着第二条新闻复核。
 * 3. **时新**——发布 3 小时内（补跑窗口，用户 2026-12-02）。主路是判定落库即排，
 *    这个窗口只管扫描捞漏与补跑；旧闻被重新评估后不该再触发一次分析。
 *
 * 另加一道**冷启动闸**：不早于自动分析启用的时刻。否则打开那一刻，窗口内积压的旧闻会被
 * 整批跑一遍——那是几十次模型调用，而且每一条在当时都已经过期了。
 *
 * 四道闸都是**数据判据**，不是句式：输入是记录里的字段，输出是一个原因码。
 *
 * **「谁判的」这道闸必须留着**（用户 2026-11 定：模型不可用时可退回规则，但规则判定不得触发
 * 推送/分析）。读取侧已经不把历史规则行当当前判定（2026-12-07），但那是**显示**口径，不能
 * 当**准入**判据：2026-12-13 就是把它当成了同一件事，导致一条 `engine: 'rules'` 的判定被放行、
 * 排进分析。判据只有一处——这里；契约侧 `isAlertWorthy` 的 `engine === 'model'` 与它等价。
 *
 * **不设每日条数上限**（用户 2026-12-09：「我都说了要放开，我要观察问题」）：量由内容决定，
 * 不按到达顺序砍。被拒的新闻照常留在列表里，读者可以手动按条解读——那条路不经过这里。
 */

export const newsSentimentTriggerPolicy = Object.freeze({
  version: 'marketAnalysisNewsSentimentTriggerPolicy.v1',
  /** 模块 id 与规则 id 合成触发键：`signal.<moduleId>.<ruleId>`（模块信号的键形）。 */
  moduleId: 'news-sentiment',
  ruleId: 'strong-story',
  /**
   * 自动分析的门槛：**只跑高强度（4–5 档）**（用户 2026-12-02 拍定，原话「AI 分析只分析高的」）。
   * 中档（3）不自动分析，读者仍可在卡片上手动「按条解读」——那道闸不经过这里。
   *
   * **只写档位名，不写数字**：强度 1–5 到三档的映射住在 `contracts/newsSentimentTiers.ts`
   * （`tierOf`），界面、推送、这里共用一份。在这里写 `strength >= 4` 就是第二份边界。
   */
  minimumTier: 'high' as NewsSentimentTierThreshold,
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
  /** 本地小模型判过、明确说「不值得深读」（deep_read = no）。 */
  | 'deep-read-declined'
  /** 强度不够：1–2 档是噪声。只留给**没有 deep_read** 的历史行（与模型没判出来时）。 */
  | 'sentiment-below-strength'
  /** 挑不出实体：没有归并键，同一件事无法只判一次。 */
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
 * 判定只要这几个字段：多要一个字段，调用方就得多读一遍库。
 *
 * `deepRead` 是升级闸的判据（用户 2026-12-09：「让本地模型做大部分判断，过滤什么时候上升到申猴」）；
 * 它缺席的行（旧记录、或模型没答出来）走原来的强度判据。
 */
export type NewsSentimentTriggerInput = Readonly<
  Pick<NewsSentimentRecord, 'engine' | 'strength' | 'storyKey' | 'publishedAt'> & {
    deepRead?: NewsSentimentDeepRead
  }
>

const CANONICAL_UTC_MILLIS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u

/**
 * 判定这道闸。顺序即口径：先看是谁判的，再看强度，再看能不能归并，最后看时间。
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
  // 这道闸删掉过一次（2026-12-07 退役规则引擎时，理由被写成了「读取侧只给模型判定」），代价是
  // 一条 rules 行静默排进分析——显示口径不是准入判据，两件事必须分开。
  if (record.engine !== 'model') return { decision: 'skipped', reasonCode: 'sentiment-rules-engine' }
  // 升级闸（用户 2026-12-09）：本地小模型说「不值得深读」就到此为止。
  // `unanswered` 与缺失（旧行）都算「没判」——没判不是「判了不值得」，回落原来的强度判据，
  // 不许当成 no 拒掉（否则模型偶尔答不出就静默少分析一条强新闻）。
  if (record.deepRead === 'no') return { decision: 'skipped', reasonCode: 'deep-read-declined' }
  const decidedByDeepRead = record.deepRead === 'yes'
  // 档位比较只走契约：`tierOf` 对非有限值给 low，所以这里不需要（也不许）另加 `strength == null`
  // 之类的分支——那正是「第二份边界」长出来的地方。
  if (!decidedByDeepRead && !meetsTierThreshold(tierOf(record.strength), newsSentimentTriggerPolicy.minimumTier)) {
    return { decision: 'skipped', reasonCode: 'sentiment-below-strength' }
  }
  // 只有空白也算没有键：写侧守卫拒绝 `story:` 开头但内容空白的键，这里与 `isAlertWorthy`
  // 用同一个判据（`trim()`），否则两处对「有没有键」会给出不同答案。
  if (record.storyKey === undefined || record.storyKey.trim().length === 0) {
    return { decision: 'skipped', reasonCode: 'sentiment-no-story-key' }
  }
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
  return { decision: 'queued', triggerKey: newsSentimentTriggerKey, storyKey: record.storyKey, reasonCode: 'sentiment-story-strong' }
}

/**
 * 去重键：同一件事只判一次。
 *
 * 用归并键本身，**不用条目 id**：一条新闻被重新评分会得到新的 `itemId` 时间戳，而它讲的是
 * 同一件事——用条目 id 去重，同一件事会被判第二遍、第三遍。
 */
/**
 * 三件套（模型判定 + 档位达标 + 有归并键）在契约里已经有一份 `isAlertWorthy`。
 *
 * 这里按「谁没过」分档回来给原因码，但**判断本身必须与它等价**：等价的判据由用例扫描
 * 1–5 档逐档比对（`decide(...).decision === 'queued'` ⇔ `isAlertWorthy(...)`）。将来谁在
 * 这里改边界、却没改契约，那组用例先红。
 *
 * 保留这个再实现一次的理由只有一个：读者要看到具体是哪一条没过（规则兜底 / 不够强 / 挑不出实体），
 * 而 `isAlertWorthy` 只回答「值不值得推」。
 */
export function newsSentimentEligible(record: NewsSentimentTriggerInput): boolean {
  return isAlertWorthy({
    engine: record.engine,
    strength: record.strength,
    ...(record.storyKey === undefined ? {} : { storyKey: record.storyKey }),
    threshold: newsSentimentTriggerPolicy.minimumTier
  })
}

export function newsSentimentDedupeKey(record: NewsSentimentTriggerInput): string | undefined {
  return record.storyKey === undefined || record.storyKey.trim().length === 0 ? undefined : record.storyKey
}