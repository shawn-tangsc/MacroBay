import type { NewsPolarity } from '../service/intelligence/schema/newsSentiment'

/**
 * 「一次新闻运行给殿汇报什么」的**唯一拼法**（Chief 2026-12-11 拍）。
 *
 * 殿列表一行要读成三行：动作 / 对象 / 结果。这一份只管后两段：
 * - `object`：那条新闻的标题（中文界面优先中文译文，缺才用原文）；
 * - `summary`：`方向 · 强度 N/5 · 结论一句`——**与推送正文共用这一份**，不许两处各拼一次
 *   （否则很快出现「偏空 · 强度 4/5」和「偏空，强度四级」并存）。
 *
 * 两条硬规矩：
 * 1. **拿不到就返回 `undefined`**，绝不造「内容读不到」这类句子塞进 summary——缺什么用结构化字段表达，
 *    不用话术（2026-12-11 产品经理与架构师同口径）。
 * 2. **方向只出现一次**：`reason_text` 自己就以方向词开头（「中性：政府资金…」），直接拼会变成
 *    「中性 · 强度 3/5 · 中性：政府资金…」。这里负责把开头那截方向词和冒号剥掉。
 *
 * 只吃 `itemId + judgement`：runId 在分析库、判定在评分库，凑这两样是写点的事。
 */

/** 方向 → 读者看的词（与推送、结论句同一套字）。 */
const DIRECTION_LABEL: Readonly<Record<NewsPolarity, string>> = Object.freeze({
  bullish: '偏多',
  bearish: '偏空',
  neutral: '中性',
  mixed: '混合'
})

/** 判定行里这一份拼法要的字段（只取需要的，不绑定整条记录）。 */
export type NewsJudgementLineInput = Readonly<{
  polarity?: NewsPolarity
  strength?: number
  /** 一句结论（可能自带「中性：」前缀）。 */
  reasonText?: string
}>

/** 结论段：剥掉开头的方向词与冒号，返回纯事实那半句；没有就返回 undefined。 */
export function newsConclusionBodyOf(reasonText: string | undefined): string | undefined {
  if (reasonText === undefined) return undefined
  const trimmed = reasonText.trim()
  if (trimmed.length === 0) return undefined
  const stripped = trimmed.replace(/^(偏多|偏空|中性|混合)\s*[:：,，。.\-—]?\s*/u, '').trim()
  return stripped.length === 0 ? undefined : stripped
}

/**
 * 判定那一句：`方向 · 强度 N/5 · 结论`。方向/强度缺一就给 undefined——
 * 半个判定比没有更糟（读者会把「强度 3/5」当成完整结论）。
 */
export function newsJudgementLineOf(input: NewsJudgementLineInput): string | undefined {
  if (input.polarity === undefined || input.strength === undefined) return undefined
  const head = `${DIRECTION_LABEL[input.polarity]} · 强度 ${input.strength}/5`
  const body = newsConclusionBodyOf(input.reasonText)
  return body === undefined ? head : `${head} · ${body}`
}

export type NewsWorkLogContent = Readonly<{ object: string; summary: string }>

/** 写点要喂进来的判定：标题（中文优先）+ 判定行三字段。 */
export type NewsWorkLogJudgement = Readonly<{
  title?: string
  titleZh?: string
}> & NewsJudgementLineInput

/**
 * 殿行内容：`object` 是那条新闻的标题，`summary` 是判定那一句。
 * 任一段拼不出来都返回 `undefined`（调用方据此**不写这一行**，而不是写一行空话）。
 */
export function newsWorkLogContentOf(
  itemId: string | undefined,
  judgement: NewsWorkLogJudgement | undefined
): NewsWorkLogContent | undefined {
  if (itemId === undefined || judgement === undefined) return undefined
  const titleZh = judgement.titleZh?.trim() ?? ''
  const title = judgement.title?.trim() ?? ''
  const object = titleZh.length > 0 ? titleZh : title
  if (object.length === 0) return undefined
  const summary = newsJudgementLineOf(judgement)
  if (summary === undefined) return undefined
  return { object, summary }
}
