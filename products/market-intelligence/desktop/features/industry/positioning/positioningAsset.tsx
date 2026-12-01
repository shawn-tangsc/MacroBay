import { StatusPill, type StatusPillTone } from '@platform/ui/components/status-pill'
import { Tooltip } from '@platform/ui/components/tooltip'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { PositioningState } from '../../../../contracts/openInterestPositioning'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import {
  formatDashboardChange,
  formatDashboardNotional,
  type DashboardPositioningPoint
} from '../../../pages/intelligence/dashboardOpenInterestModel'

import { formatRate } from './PositioningChart'
import { PositioningEntryLink } from './positioningEntryLink'
import { resolvePositioningNote } from './positioningNotes'
import type { PositioningPanelText } from './positioningText'

/**
 * The six state labels, one literal key each.
 *
 * Literal for the same reason as the help bullets: a template string hides the key from the guard,
 * and the guard is the only thing that can tell a live key from a typo.
 */
export const positioningStateLabelKeys: Readonly<Record<PositioningState, string>> = Object.freeze({
  deleveraging: 'pages.intelligence.portal.dashboard.positioning.states.deleveraging',
  'short-crowded': 'pages.intelligence.portal.dashboard.positioning.states.short-crowded',
  'long-crowded': 'pages.intelligence.portal.dashboard.positioning.states.long-crowded',
  refilling: 'pages.intelligence.portal.dashboard.positioning.states.refilling',
  neutral: 'pages.intelligence.portal.dashboard.positioning.states.neutral',
  mixed: 'pages.intelligence.portal.dashboard.positioning.states.mixed'
})

export type Rate = Readonly<{ observedAt: string; ratePercent: number; paymentDirection: 'long-pays-short' | 'short-pays-long' | 'neutral' }>

/**
 * The six states are a reading, not a verdict on severity: a market that is deleveraging or
 * crowded needs a look, refilling is ordinary, and "neutral" or "mixed" is simply information.
 * Tones are the closed set; the word stays on the row either way.
 */
function statePillTone(state: PositioningState): StatusPillTone {
  if (state === 'refilling') return 'ok'
  if (state === 'neutral' || state === 'mixed') return 'info'
  return 'warn'
}

/**
 * One asset as a small reading card: who it is and what state it is in, what the rate costs,
 * how big the position is, and how it moved over the two windows the analysis uses.
 *
 * The colour at the left edge is the asset's line colour in the chart, which is what ties a
 * column of numbers to a curve three hundred pixels to its right. The state sits beside the
 * name rather than under the numbers: it answers "what am I looking at" before the reader has
 * read a single figure.
 *
 * 费率与持仓名义额两个数是外链（用户 2026-11-27）：只包数值与箭头，名字、方向词留在锚点外——
 * 「多头付费」说的是方向，不是这次要看的数。没有数时退成今天的样子，不给一枚指向空处的箭头。
 */
export function Asset({ asset, text, rate, rateAgo, change, notional, state, hideRate, hideNotional }: Readonly<{
  asset: 'btc' | 'eth'
  text: PositioningPanelText
  rate?: Rate
  rateAgo?: Rate
  change?: Readonly<{ h1Pct?: number; h24Pct?: number }>
  notional?: DashboardPositioningPoint
  state: PositioningState | undefined
  /** 这一格不可用时**不画**：不做一串破折号，那个位置由卡片上那行状态说明接手。 */
  hideRate?: boolean
  hideNotional?: boolean
}>): React.ReactElement {
  const resolveProductKey = useProductTextKey()
  // 口径说明收在一颗 ⓘ 里（界面 2026-11-08）：正文只留读数与证据，元说明不占版面。
  const resolveNote = resolvePositioningNote(useShellLanguage())
  const rateValue = rate ? formatRate(rate.ratePercent) : undefined
  const rateNode = rateValue === undefined
    ? undefined
    : <span className="mi-positioning-panel__rate" data-direction={rate?.paymentDirection}>{rateValue}</span>
  const notionalValue = notional ? formatDashboardNotional(notional.notionalUsd) : undefined
  const notionalNode = (
    <b className="mi-positioning-panel__value">{notionalValue ?? text.missingValue}</b>
  )
  return (
    <div className="mi-positioning-panel__asset" data-asset={asset} data-funding-latest={asset}>
      <div className="mi-positioning-panel__asset-head">
        <span className="mi-positioning-panel__name">{text.assets[asset]}</span>
        {state ? (
          // One line: the numbers the conclusion was drawn from, so it can be checked rather than
          // trusted. A single sentence stays on the tooltip; the paragraph lives in the help above.
          <Tooltip
            labelKey="pages.intelligence.portal.dashboard.positioning.stateWhy"
            labelParams={{
              change: formatDashboardChange(change?.h24Pct),
              now: rate ? formatRate(rate.ratePercent) : text.missingValue,
              ago: rateAgo ? formatRate(rateAgo.ratePercent) : text.missingValue
            }}
            resolveText={resolveProductKey}>
            <span className="mi-positioning-panel__state" data-state={state} tabIndex={0}>
              <StatusPill tone={statePillTone(state)} labelKey={positioningStateLabelKeys[state]} resolveText={resolveProductKey} />
            </span>
          </Tooltip>
        ) : null}
      </div>
      <div className="mi-positioning-panel__quote">
        {rateNode
          ? <>
              {hideRate
                ? rateNode
                : <PositioningEntryLink asset={asset} fact="funding" value={rateValue!} text={text}>{rateNode}</PositioningEntryLink>}
              <span className="mi-positioning-panel__pay">{text.paymentDirections[rate!.paymentDirection]}</span>
            </>
          : <span className="mi-positioning-panel__rate">{text.missingValue}</span>}
      </div>
      <div className="mi-positioning-panel__row" data-layout="level">
        <span className="mi-positioning-panel__label">{text.notional}</span>
        {notionalValue !== undefined && !hideNotional
          ? <PositioningEntryLink asset={asset} fact="notional" value={notionalValue} text={text}>{notionalNode}</PositioningEntryLink>
          : notionalNode}
      </div>
      <div className="mi-positioning-panel__row" data-layout="pair">
        <span className="mi-positioning-panel__pair">
          <i className="mi-positioning-panel__label">{text.change1h}</i>
          <b className="mi-positioning-panel__value">{formatDashboardChange(change?.h1Pct)}</b>
        </span>
        <span className="mi-positioning-panel__pair">
          <i className="mi-positioning-panel__label">{text.change24h}</i>
          <b className="mi-positioning-panel__value">{formatDashboardChange(change?.h24Pct)}</b>
        </span>
      </div>
    </div>
  )
}
