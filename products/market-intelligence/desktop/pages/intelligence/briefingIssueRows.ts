import type { BriefingMarketRow, BriefingPulseRow } from '../../../contracts/dailyBriefing'
import type { BriefingIssue, BriefingIssueInput, BriefingIssueTemplate } from './dailyBriefingIssues'
import type { DailyBriefingText } from './dailyBriefingText'
import { formattedClock, unavailableRowCopy } from './dailyBriefingUnavailableRow'
import { fillTemplate, rowLabel, rowSource } from './dailyBriefingIssueLabels'

/**
 * 读数行在右列的缺口：来源关掉、读不到、陈旧、没有可用值、变化给不出，以及「这一行是用合成序列
 * 取来的，所以不参与近 20 日分位」。
 *
 * 从 `dailyBriefingIssues.ts` 抽出来（那个文件是基线文件、只许变短）。判据仍然只读冻结的文档：
 * 合成那条看的是行自己的 `labelKey`——正式序列回来那天它就不再是 `dxySynthetic`，这条缺口自然消失。
 */
type AddIssue = (issue: Omit<BriefingIssue, 'at' | 'code'> & Readonly<{ at?: string }>) => void

export function collectRows(input: BriefingIssueInput, add: AddIssue): void {
  const { document, text } = input
  const rows: readonly (BriefingMarketRow | BriefingPulseRow)[] = [
    ...document.data.market,
    ...document.data.funds,
    ...(document.data.sentiment.fearGreed ? [document.data.sentiment.fearGreed] : [])
  ]
  for (const row of rows) {
    const label = rowLabel(text, row.labelKey)
    const source = rowSource(row.id, text)
    const at = row.observedAt ?? document.edition.generatedAt
    if (row.state === 'source-disabled') {
      add({
        id: `data:${row.id}:disabled`, severity: 'warning', category: 'data', template: 'row-disabled', source, at,
        title: fillTemplate(text.limits.row.disabled, { row: label }), advice: text.limits.advice.enableSource
      })
      continue
    }
    if (row.state === 'unavailable') {
      const copy = unavailableRowCopy({
        text, label, rowId: row.id, ...(row.reason ? { reason: row.reason } : {}),
        cutoff: formattedClock(input.formatTime(input.document.edition.windowEnd, 'minute'))
      })
      add({
        id: `data:${row.id}:unavailable`, severity: 'warning', category: 'data', source, at,
        template: copy.template, title: copy.title, advice: copy.advice
      })
      continue
    }
    // 美元这一行取的是**合成序列**时，分位没有可排的序列：缺口栏说清「为什么不参与、所以没有高低位」。
    // 正式序列回来的那天 labelKey 就不再是 `dxySynthetic`，这条自然消失（用例钉住，不是常驻模板）。
    if (row.id === 'dxy' && row.labelKey === 'dailyBriefing.row.dxySynthetic' && row.state === 'available') {
      add({
        id: `data:${row.id}:no-percentile`, severity: 'info', category: 'data', template: 'row-no-percentile', source, at,
        title: fillTemplate(text.limits.row.noPercentile, { row: label }), advice: text.limits.advice.noPercentile
      })
    }
    if (row.state === 'stale') {
      add({
        id: `data:${row.id}:stale`, severity: 'warning', category: 'data', template: 'row-stale', source, at,
        title: fillTemplate(text.limits.row.stale, { row: label, time: input.formatTime(at, 'minute') }),
        advice: text.limits.advice.checkSource
      })
    } else if (row.value === null) {
      add({
        id: `data:${row.id}:no-value`, severity: 'warning', category: 'data', template: 'row-no-value', source, at,
        title: fillTemplate(text.limits.row.noValue, { row: label }), advice: text.limits.advice.waitCollection
      })
    }
    if (row.changeReason) collectChangeReason(input, add, row, label, source)
  }
}

/** A change that exists in principle but cannot be shown is explained, never left blank. */
function collectChangeReason(
  input: BriefingIssueInput,
  add: AddIssue,
  row: BriefingMarketRow | BriefingPulseRow,
  label: string,
  source: string
): void {
  const { document, text } = input
  const at = row.observedAt ?? document.edition.generatedAt
  const insufficient = row.changeReason === 'insufficient-window'
  let template: BriefingIssueTemplate = insufficient ? 'insufficient-window' : 'no-baseline'
  let title = fillTemplate(insufficient ? text.limits.row.insufficientWindow : text.limits.row.noBaseline, { row: label })
  if (!insufficient && row.id === 'fear-greed' && row.observedAt) {
    const elapsed = Date.parse(document.edition.windowEnd) - Date.parse(row.observedAt)
    if (Number.isFinite(elapsed) && elapsed > 0) {
      template = 'no-baseline-last-release'
      title = fillTemplate(text.limits.row.noBaselineLastRelease, {
        row: label,
        time: input.formatTime(row.observedAt, 'minute'),
        interval: intervalText(elapsed, text)
      })
    }
  }
  add({
    id: `baseline:${row.id}:${insufficient ? 'insufficient-window' : 'no-baseline'}`,
    severity: 'warning', category: 'baseline', template, source, at, title,
    advice: insufficient ? text.limits.advice.widenWindow : text.limits.advice.waitNextRelease
  })
}

/** 「上次发布于 X、间隔 {interval}」里那个间隔；同一份文案在时点那条缺口里也用。 */
export function intervalText(elapsedMs: number, text: DailyBriefingText): string {
  const minutes = Math.max(1, Math.round(elapsedMs / 60_000))
  if (minutes < 60) return fillTemplate(text.limits.interval.minutes, { count: String(minutes) })
  const hours = Math.round(minutes / 60)
  if (hours < 48) return fillTemplate(text.limits.interval.hours, { count: String(hours) })
  return fillTemplate(text.limits.interval.days, { count: String(Math.round(hours / 24)) })
}
