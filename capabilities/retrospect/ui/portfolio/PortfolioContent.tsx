/**
 * 午马驾驶舱的唯一内容实现（B2-A）：无连接首次空态 / 已配置未同步态 / 读失败；
 * 抽屉、隐藏页、产品顶部按钮都渲染同一份 `PortfolioContent`。数据只来自 `getState`。
 */
import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import type { RetrospectStateView } from '../../contracts/connectionState'
import type { PortfolioSnapshotView } from '../../contracts/portfolioSnapshot'
import { useRetrospectText } from '../../i18n'
import { PortfolioPositions } from './PortfolioPositions'
import { openPortfolioSettings, type PortfolioPhase } from './usePortfolioState'

export type PortfolioContentProps = Readonly<{
  phase: PortfolioPhase
  state: RetrospectStateView | null
  snapshot: PortfolioSnapshotView | null
  onRetry: () => void
}>

export function PortfolioContent(props: PortfolioContentProps): ReactElement {
  const { t } = useRetrospectText()
  const state = props.state
  const snapshot = props.snapshot
  const hasConnection = state !== null && state.slots.some((slot) => slot.hasCredentials)
  const allNeverSynced = snapshot !== null
    && snapshot.connections.length > 0
    && snapshot.connections.every((view) => view.availability === 'never-synced')
    && snapshot.coinGroups.length === 0

  return <div className="retrospect-portfolio__content" data-portfolio-content="true">
    {props.phase === 'loading'
      ? <LoadingState label={t('retrospect.portfolio.loading')} layout="inline" size="sm" />
      : props.phase === 'error' || state === null || snapshot === null
        ? <StateView
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: props.onRetry }}
          reasonCode="unreadable"
          size="md"
          state="error" />
        : !hasConnection
          ? <StateView
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.open_settings, onSelect: () => { openPortfolioSettings(state.slots) } }}
            productActionLabel={{ key: 'retrospect.portfolio.connect', resolve: (key) => t(key) }}
            productReason={{ key: 'retrospect.portfolio.noConnectionReason', resolve: (key) => t(key) }}
            productTitle={{ key: 'retrospect.portfolio.noConnectionTitle', resolve: (key) => t(key) }}
            reasonCode="never-created"
            size="md"
            state="empty" />
          : allNeverSynced || snapshot.connections.length === 0
          ? <StateView
            productReason={{ key: 'retrospect.portfolio.neverSyncedReason', resolve: (key) => t(key) }}
            productTitle={{ key: 'retrospect.portfolio.neverSyncedTitle', resolve: (key) => t(key) }}
            reasonCode="not-yet"
            size="md"
            state="empty" />
          : <PortfolioPositions snapshot={snapshot} state={state} />}
  </div>
}
