/**
 * 驾驶舱持仓区（B2-4）：只渲染「持仓」页签（交易留 B3）；视图切换按交易所 / 按币种，
 * 数据全部来自 getPortfolioSnapshot 的真实快照与合计，不造空表/假数据。
 */
import type { ReactElement } from 'react'
import { useState } from 'react'

import { Segmented } from '@platform/ui/components/segmented'
import { Tabs } from '@platform/ui/components/tabs'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { RetrospectStateView } from '../../contracts/connectionState'
import type { PortfolioSnapshotView } from '../../contracts/portfolioSnapshot'
import { useRetrospectText } from '../../i18n'
import { PortfolioCoinView } from './PortfolioCoinView'
import { ExchangeBlock } from './PortfolioExchangeView'
import { PortfolioOverviewSection } from './PortfolioOverviewSection'
import { PortfolioTrades } from '../trades/PortfolioTrades'

export type PortfolioPositionsProps = Readonly<{
  state: RetrospectStateView
  snapshot: PortfolioSnapshotView
}>

export function PortfolioPositions(props: Readonly<PortfolioPositionsProps>): ReactElement {
  const { t, localize } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const [view, setView] = useState<'exchange' | 'coin'>('exchange')
  const [tab, setTab] = useState<'positions' | 'trades'>('positions')
  const slotsById = new Map(props.state.slots.flatMap((slot) =>
    slot.connectionId === null ? [] : [[slot.connectionId, slot] as const]))

  const exchangeView = <div className="retrospect-pos-exchange-view">
    {props.snapshot.connections.map((connection) => <ExchangeBlock
      unmapped={props.snapshot.unmapped.filter((item) => item.connectionId === connection.connectionId)}
      unsupported={props.snapshot.unsupported.filter((item) => item.connectionId === connection.connectionId)}
      key={connection.connectionId}
      localize={localize}
      slot={slotsById.get(connection.connectionId)}
      state={props.state}
      t={t}
      view={connection} />)}
  </div>

  return <div className="retrospect-positions">
    <Tabs
      ariaLabelKey="retrospect.portfolio.tabsLabel"
      items={[
        { value: 'positions', labelKey: 'retrospect.portfolio.tabPositions' },
        { value: 'trades', labelKey: 'retrospect.trades.tab' }
      ]}
      onChange={(value) => { setTab(value === 'trades' ? 'trades' : 'positions') }}
      panels={{
        positions: <>
          <PortfolioOverviewSection
            connections={props.snapshot.connections}
            overview={props.snapshot.overview}
            state={props.state} />
          <div className="retrospect-pos-top">
            <Segmented
              ariaLabelKey="retrospect.portfolio.viewLabel"
              items={[
                { value: 'exchange', labelKey: 'retrospect.portfolio.viewExchange' },
                { value: 'coin', labelKey: 'retrospect.portfolio.viewCoin' }
              ]}
              onChange={(value) => { setView(value as 'exchange' | 'coin') }}
              resolveText={t}
              value={view} />
            <span className="retrospect-pos-meta">
              {t('retrospect.portfolio.metaBase', { time: formatTime(props.snapshot.readAt, 'minute') })}
            </span>
          </div>
          {view === 'exchange'
            ? exchangeView
            : <PortfolioCoinView snapshot={props.snapshot} state={props.state} />}
        </>,
        trades: <PortfolioTrades state={props.state} />
      }}
      resolveText={t}
      value={tab} />
  </div>
}
