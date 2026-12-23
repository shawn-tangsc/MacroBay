/**
 * 驾驶舱顶部跨所「总览」（B2-F / N50 / v3）：只消费读侧 overview，不自己算第二套合计。
 * - 两个合约合计带各所组成与可用性；缺数不写 0、不静默少算；
 * - 现货只给币种覆盖（未估值），不给金额合计；
 * - 具名「部分数据不可用」在数据齐全时不出现。
 */
import type { ReactElement } from 'react'

import { CardStatusLight, type CardStatusLightTone } from '@platform/ui/components/card-status-light'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { StatusPill } from '@platform/ui/components/status-pill'

import type { RetrospectStateView } from '../../contracts/connectionState'
import type {
  OverviewTotal,
  PortfolioConnectionView,
  PortfolioOverview
} from '../../contracts/portfolioSnapshot'
import { useRetrospectText } from '../../i18n'
import { formatMoney, formatQuantity } from '../format/retrospectDisplayFormat'
import {
  connectionLightTone,
  exchangeNameOf,
  excludedSourcesText,
  reasonsText
} from './portfolioModel'

type T = (key: string, params?: Readonly<Record<string, string | number>>) => string

function TotalBlock(props: Readonly<{
  total: OverviewTotal
  titleKey: string
  nameOf: (exchangeId: string) => string
  lightToneOf: (connectionId: string, exchangeId: string) => CardStatusLightTone
  t: T
}>): ReactElement {
  const { total, t } = props
  const unavailable = t('retrospect.portfolio.unavailable')
  const formatValue = (value: string, unit: string | null): string =>
    unit === 'USDT' ? formatMoney(value) : formatQuantity(value)
  const totalText = total.total === null
    ? unavailable
    : `${formatValue(total.total, total.unit)} ${total.unit}`
  return <div className="retrospect-overview__total" data-overview-caliber={total.caliber}>
    <div className="retrospect-overview__total-head">
      <span className="retrospect-overview__total-label">{t(props.titleKey)}</span>
      {total.availability === 'partial'
        ? <StatusPill labelKey="retrospect.portfolio.totalPartial" resolveText={t} tone="warn" />
        : total.availability === 'unavailable'
          ? <StatusPill labelKey="retrospect.portfolio.unavailable" resolveText={t} tone="bad" />
          : null}
    </div>
    <div className="retrospect-overview__total-value">{totalText}</div>
    <div className="retrospect-overview__components">
      {total.components.map((component) => {
        const name = props.nameOf(component.exchangeId)
        const value = component.availability === 'available' && component.value !== null
          ? `${formatValue(component.value, component.unit ?? null)} ${component.unit ?? ''}`.trim()
          : unavailable
        const reasons = component.missingReasons.length > 0
          ? reasonsText(t, component.missingReasons)
          : component.availability === 'available' ? '' : reasonsText(t, ['source-unreadable'])
        return <span className="retrospect-overview__component" key={`${component.connectionId}:${component.exchangeId}`}>
          <CardStatusLight tone={props.lightToneOf(component.connectionId, component.exchangeId)} />
          {name} {value}{reasons === '' ? '' : `（${reasons}）`}
        </span>
      })}
    </div>
  </div>
}

export function PortfolioOverviewSection(props: Readonly<{
  overview: PortfolioOverview
  connections: readonly PortfolioConnectionView[]
  state: RetrospectStateView
}>): ReactElement | null {
  const { t, localize } = useRetrospectText()
  const { overview } = props
  if (overview.derivativeEquity.components.length === 0) return null
  const views = new Map(props.connections.map((view) => [view.connectionId, view]))
  const slotsById = new Map(props.state.slots.flatMap((slot) =>
    slot.connectionId === null ? [] : [[slot.connectionId, slot] as const]))
  const nameOf = (exchangeId: string): string => exchangeNameOf(views, slotsById, exchangeId, localize)
  const lightToneOf = (connectionId: string, exchangeId: string): CardStatusLightTone => {
    const slot = slotsById.get(connectionId)
      ?? props.state.slots.find((item) => item.exchangeId === exchangeId)
    return connectionLightTone(slot, views.get(connectionId))
  }
  const excluded = excludedSourcesText(t, overview.excludedSources, nameOf)
  const spotText = overview.spotCoverage.availability === 'unavailable'
    ? t('retrospect.portfolio.overviewSpotUnavailable')
    : t('retrospect.portfolio.overviewSpotCoverage', { n: overview.spotCoverage.coinCount ?? 0 })

  const parts: string[] = []
  const addPart = (part: string): void => {
    if (!parts.includes(part)) parts.push(part)
  }
  for (const total of [overview.derivativeEquity, overview.derivativeUnrealizedPnl]) {
    for (const component of total.components) {
      if (component.missingReasons.length > 0) {
        addPart(`${nameOf(component.exchangeId)}：${reasonsText(t, component.missingReasons)}`)
      } else if (component.availability !== 'available') {
        addPart(`${nameOf(component.exchangeId)}：${reasonsText(t, ['source-unreadable'])}`)
      }
    }
  }
  if (overview.spotCoverage.availability !== 'complete') {
    const reasons = overview.spotCoverage.missingReasons.length > 0
      ? overview.spotCoverage.missingReasons : ['source-unreadable' as const]
    addPart(`${t('retrospect.portfolio.overviewSpotLabel')}：${reasonsText(t, reasons)}`)
  }
  const totalsMissing = overview.derivativeEquity.availability === 'unavailable'
    && overview.derivativeUnrealizedPnl.availability === 'unavailable'
    && overview.spotCoverage.availability === 'unavailable'
  const notice = parts.length === 0
    ? null
    : <InlineNotice resolveText={t} tone={totalsMissing ? 'danger' : 'caution'} wrap>
      {t(totalsMissing ? 'retrospect.portfolio.unavailableTotalsNamed' : 'retrospect.portfolio.partialNamed', {
        missing: parts.join(t('retrospect.settings.listSeparator'))
      })}
    </InlineNotice>

  return <section aria-label={t('retrospect.portfolio.overviewLabel')} className="retrospect-overview" data-portfolio-overview="true">
    <div className="retrospect-overview__head">
      <h3>{t('retrospect.portfolio.overviewTitle')}</h3>
    </div>
    <div className="retrospect-overview__totals">
      <TotalBlock lightToneOf={lightToneOf} nameOf={nameOf} t={t} titleKey="retrospect.portfolio.overviewEquityTotal" total={overview.derivativeEquity} />
      <TotalBlock lightToneOf={lightToneOf} nameOf={nameOf} t={t} titleKey="retrospect.portfolio.overviewUnrealizedTotal" total={overview.derivativeUnrealizedPnl} />
    </div>
    <div className="retrospect-overview__spot">
      <span>{spotText}</span>
      {overview.spotCoverage.availability === 'partial'
        ? <StatusPill labelKey="retrospect.portfolio.totalPartial" resolveText={t} tone="warn" />
        : overview.spotCoverage.availability === 'unavailable'
          ? <StatusPill labelKey="retrospect.portfolio.unavailable" resolveText={t} tone="bad" />
          : null}
    </div>
    {notice}
    {excluded === ''
      ? null
      : <div className="retrospect-overview__excluded">
        {t('retrospect.portfolio.totalExcluded', { sources: excluded })}
      </div>}
  </section>
}
