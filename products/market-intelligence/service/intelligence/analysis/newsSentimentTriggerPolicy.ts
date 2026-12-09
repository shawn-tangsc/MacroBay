import { isAlertWorthy, meetsTierThreshold, tierOf, type NewsSentimentTierThreshold } from '../../../contracts/newsSentimentTiers'
import type { NewsSentimentRecord } from '../schema/newsSentiment'

/**
 * 重点舆情什么时候自动跑一次分析（用户 2026-11-27 定）。
 *
 * 这条线在「自动触发收缩」时被整段删掉过，所以现在是**重新接上**，不是修一个坏掉的判断：
 * 没有开关可以打开，判据必须从零写清楚。四个条件全过才跑：
 *
 * 1. **只认高强度**——1–5 档里的第 4 档起（用户 2026-12-02 定：「AI 分析只分析高的」）。
 *    5 档是可能改变趋势的冲击，4 档直接影响资金流或供需；3 档只影响整体风险偏好或一类资产，
 *    不再自动分析（卡片照显、读者可手动按条解读），1–2 档是噪声。
 * 2. **有归并键**——没有 `storyKey` 说明这条新闻挑不出实体，它既不能与别的条目归并，
 *    也就无法回答「同一件事只判一次」，跑出来的结论没人能对着第二条新闻复核。
 * 3. **时新**——发布 3 小时内（补跑窗口，用户 2026-12-02）。主路是判定落库即排，
 *    这个窗口只管扫描捞漏与补跑；旧闻被重新评估后不该再触发一次分析。
 *
 * 另加一道**冷启动闸**：不早于自动分析启用的时刻。否则打开那一刻，窗口内积压的旧闻会被
 * 整批跑一遍——那是几十次模型调用，而且每一条在当时都已经过期了。
 *
 * 三道闸都是**数据判据**，不是句式：输入是记录里的字段，输出是一个原因码。规则引擎已退役
 * （2026-12-07），读取侧只给模型判定，所以这里不再有「谁判的」这道闸。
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
   * 一天最多放行几条自动分析（2026-12-09 用户：频道额度撤掉，只留各模块自己的闸）。
   *
   * 为什么是 10：新闻线此前**没有上限**，实测一天 39–51 条「4–5 档 + 3 小时内」全部各起一次，
   * 把结论推送通道吃光、其他生肖下半天收不到。近 6 天的中位是 11 条，10 正好落在中位量级。
   * 只限**自动**（手动按条解读免闸），被挡的仍在列表里、读者可手点。
   */
  dailyEligibleLimit: 10,
  /**
   * 时新闸／补跑窗口：**只补最近 3 小时**（用户 2026-12-02：「补跑，最多只补跑3个小时内没跑成功的
   * 高重要性的」）。主路是事件驱动（判定落库即排），这个窗口事实上只管补跑与扫描捞漏：
   * 发布超过 3 小时的一律不补，也不静默——账本与卡片按 `sentiment-stale` 说清。
   */
  freshnessWindowMs: 3 * 60 * 60 * 1000
})

export const newsSentimentTriggerKey = `signal.${newsSentimentTriggerPolicy.moduleId}.${newsSentimentTriggerPolicy.ruleId}`

/** 不过闸的原因。每一个都对应一条具体能改的事，不用一个泛码代替。 */
export type NewsSentimentSkipReason =
  /** 强度不够：1–2 档是噪声。 */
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

/** 判定只要这四个字段：多要一个字段，调用方就得多读一遍库。 */
export type NewsSentimentTriggerInput = Readonly<
  Pick<NewsSentimentRecord, 'engine' | 'strength' | 'storyKey' | 'publishedAt'>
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
  // 档位比较只走契约：`tierOf` 对非有限值给 low，所以这里不需要（也不许）另加 `strength == null`
  // 之类的分支——那正是「第二份边界」长出来的地方。
  if (!meetsTierThreshold(tierOf(record.strength), newsSentimentTriggerPolicy.minimumTier)) {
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