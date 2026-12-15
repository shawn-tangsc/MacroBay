import { deservesPush, type NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'

/**
 * 判读推送的门槛（用户 2026-12-13 定：一条新闻最多一条推送，唯一路径是申猴判读）。
 * 只约束**自动分析**；手动按条解读（`news.manual`）由读者点名，调用处不经过这道量级闸
 * （用户 2026-12-16：手动触发的分析完就推）。
 *
 * 判据只有一条：`magnitude ≥ 7` **且** `market_sensitivity = high`——阈值来源只有
 * `newsSentimentMagnitude.NEWS_GATE_THRESHOLDS` 一处，这里**不许再写 7 或 high 的字面比较**。
 *
 * 为什么这里还要分两种「不推」：
 * - `magnitude-absent`：评分侧的三字段还没落进这一条（今天就是这样）——不是「不够格」，是**不知道**，
 *   必须留一行诊断，否则手机会静默变哑，谁都不知道为什么；
 * - `gate-not-met`：知道，但没过闸。
 * 两者对读者的意思不同，混成一个码就查不出「为什么没推」。
 */

export type NewsPushGateDecision =
  | Readonly<{ push: true }>
  | Readonly<{ push: false; reason: 'magnitude-absent' | 'gate-not-met' }>

export function newsPushGateOf(parts: NewsMagnitude | undefined): NewsPushGateDecision {
  if (deservesPush(parts)) return { push: true }
  // 量级是 1–10 的整数（字段契约，不是阈值）：越界/非整数＝不知道，不是「不够格」。
  const value = parts?.magnitude
  const known = typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10
  return { push: false, reason: known ? 'gate-not-met' : 'magnitude-absent' }
}
