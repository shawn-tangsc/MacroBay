import type { NewsPolarity } from '../service/intelligence/schema/newsSentiment'

/**
 * 「一次新闻运行给殿汇报什么」的**唯一拼法**（Chief 2026-12-12 改定）。
 *
 * 殿行读作三行：动作 / 对象 / 结果。这一份只管后两段：
 * - `object`：那条新闻的标题（中文界面优先中文译文，缺才用原文）；
 * - `summary`：**影响哪些市场 · 谁最关心**——量级不进摘要（它是内部闸门依据，不给读者看）。
 *
 * 缺件的取舍（Chief 2026-12-12 写死，按顺序取第一个能说的）：
 * 1. 影响哪些市场 + 谁最关心 → `BTC · 矿企`
 * 2. 只有市场 → `BTC`；只有受众 → `矿企`
 * 3. 两样都没有 → 用「这条对他们意味着什么」那句（`valueLine`）
 * 4. 三样全缺 → **不写 summary**（连同对象一起缺就整条 `undefined`，调用方不写这一行）
 *
 * 两条硬规矩：
 * 1. **拿不到就不写**，绝不造「内容读不到」「未知强度」这类句子；
 * 2. **不写空括号、不写方向词与量级**：方向与量级都是内部标签，不进读者可见的这一行。
 */

/** 判定/内容里这一份拼法要的字段（只取需要的，不绑定整条记录）。 */
export type NewsWorkLogJudgement = Readonly<{
  title?: string
  titleZh?: string
  /** 影响哪些市场（人话名，如 `BTC`、`稳定币`、`美股`）；可多选，按顺序取。 */
  markets?: readonly string[]
  /** 谁最关心（现实中存在的群体名，如 `矿企`）。 */
  audience?: string
  /** 这条消息对他们意味着什么（一句经济价值）。 */
  valueLine?: string
  /**
   * 详情页「这条新闻拆出了什么」要的三样：事件类（闭集原键）、实体名、原文引句。
   *
   * 为什么挂在这一个读口上：它们与标题、受众同源自 `news_sentiment` 的**同一行**，
   * 为详情再开第二个读口就是把同一份映射写两遍（两遍迟早对不上）。殿行那三行不用它们，
   * `newsWorkLogContentOf` 也不读——只有详情投影读。
   * 原键在这里**不翻译**：翻人话归展示侧那两份表（`newsEventKindLabels` / `signalSeverityLabels`）。
   */
  eventKind?: string
  entities?: readonly string[]
  quotes?: readonly string[]
}>

export type NewsWorkLogContent = Readonly<{ object?: string; summary?: string }>

/** 摘要里各段的清洗：去空白、去引号；空串当缺失。 */
export function newsWorkLogTextOf(value: string | undefined): string | undefined {
  const trimmed = value?.replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '').trim() ?? ''
  return trimmed.length === 0 ? undefined : trimmed
}

/**
 * 摘要：`影响哪些市场 · 谁最关心`；按上面四级顺序回落，全缺就不给这一句。
 * `markets` 为多条时取前两条（读者扫一眼就够），用「、」连接。
 */
export function newsWorkLogSummaryOf(judgement: NewsWorkLogJudgement | undefined): string | undefined {
  if (judgement === undefined) return undefined
  const markets = (judgement.markets ?? []).map((value) => newsWorkLogTextOf(value)).filter((value): value is string => value !== undefined).slice(0, 2)
  const audience = newsWorkLogTextOf(judgement.audience)
  const parts = [markets.length === 0 ? undefined : markets.join('、'), audience].filter(
    (value): value is string => value !== undefined
  )
  if (parts.length > 0) return parts.join(' · ')
  return newsWorkLogTextOf(judgement.valueLine)
}

/**
 * 殿行内容：`object` 是那条新闻的标题，`summary` 是「影响哪些市场 · 谁最关心」。
 * 两段都拼不出来才返回 `undefined`；只缺一段时只给另一段——**不补空话**。
 */
export function newsWorkLogContentOf(
  itemId: string | undefined,
  judgement: NewsWorkLogJudgement | undefined
): NewsWorkLogContent | undefined {
  if (itemId === undefined || judgement === undefined) return undefined
  const titleZh = newsWorkLogTextOf(judgement.titleZh)
  const title = newsWorkLogTextOf(judgement.title)
  const object = titleZh ?? title
  const summary = newsWorkLogSummaryOf(judgement)
  if (object === undefined && summary === undefined) return undefined
  return {
    ...(object === undefined ? {} : { object }),
    ...(summary === undefined ? {} : { summary })
  }
}

/** 方向词表：给别的模块判「这句话里有没有方向」用，不在渲染里写死字面量。 */
export const NEWS_DIRECTION_WORDS: Readonly<Record<NewsPolarity, string>> = Object.freeze({
  bullish: '偏多',
  bearish: '偏空',
  neutral: '中性',
  mixed: '混合'
})
