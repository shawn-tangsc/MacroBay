import type { FlowChartRow } from './capitalFlowRows'

/**
 * 图与表共用的那一行范围说明：**这一系列是什么**（例如「全部美元稳定币」）。
 *
 * 用户 2026-11-26 当面否掉了原来并排的「按完整 UTC 日结算 · 最后一根柱 MM-DD」：那是我们内部的结算
 * 口径，读者不需要在图上读第二遍。删掉之后这里只剩范围句，**不要再加回来**——截至日已经写在稳定币
 * 那一行的行名下（`capitalTables.tsx` 的 `etf-row-as-of`），同一张卡上不需要第二处。
 *
 * 为什么是一个组件而不是两处各写一遍：图上和表里说的是同一件事，各写一遍就会在
 * 「截至哪一天」「哪一组数据」上慢慢分叉（这张卡已经因为两处各写一条样式漂移过一次）。
 * 类名只有 `mi-capital-conditions__flow-note` 一个，样式也只有一处。
 *
 * 为什么由调用方传 `rows`：一行数据都没有时整行不画——没有末点，范围句就是一句悬空的话。
 */
export type FlowNoteText = Readonly<{
  /** 范围句：这一系列是什么（例如「全部美元稳定币」）。 */
  flowScope: string
}>

export function CapitalFlowProvenance({ text, rows }: Readonly<{
  text: FlowNoteText
  rows: readonly Pick<FlowChartRow, 'tradingDate'>[]
}>): React.ReactElement | null {
  // 一行数据都没有时整行不画：没有末点，范围句就是一句悬空的话。
  if (rows.at(-1)?.tradingDate === undefined) return null
  return <p className="mi-capital-conditions__flow-note">
    <span>{text.flowScope}</span>
  </p>
}