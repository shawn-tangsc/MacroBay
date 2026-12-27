import type { ReactElement } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import {
  bazaarHotPersistenceText,
  bazaarHotTopicKey,
  bazaarKey,
  formatBazaarNumber,
  type BazaarHotTopic,
  type BazaarResolveText
} from './bazaarModel'
import { BazaarEmptyState, BazaarErrorState, BazaarLoading } from './BazaarStatus'
import type { BazaarLoadState } from './bazaarLiveData'
import type { BazaarTime } from './bazaarTime'

export type HotTopicsPanelProps = Readonly<{
  items: readonly BazaarHotTopic[]
  state: BazaarLoadState
  capturedAt: string | null
  expired: boolean
  failureReason: string | null
  onRetry: () => void
  selectedHotKey: string | null
  onSelect: (hot: BazaarHotTopic) => void
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/** 中列上半：热点追踪（当前榜过滤后全部紧凑卡 + 抓取/过期头行；超过 5 条只限高内部滚动）。 */
export function HotTopicsPanel(props: HotTopicsPanelProps): ReactElement {
  const { items, state, capturedAt, expired, failureReason, onRetry, selectedHotKey, onSelect, resolveText: t, time } = props
  const dash = t(bazaarKey('common.dash'))
  const reason = failureReason ?? resolveStateViewText(time.language, 'ui.state.error.reason.unreadable')
  const metaText = state === 'available' && capturedAt !== null
    ? t(bazaarKey('hot.meta'), {
      time: time.fullMinute(capturedAt),
      count: items.length
    }) + (expired ? t(bazaarKey('hot.expired')) : '')
    : null
  return (
    <div className={items.length > 5 ? 'panel hot-panel hot-panel--many' : 'panel hot-panel'}>
      <div className="panel-h">
        <h2>{t(bazaarKey('hot.title'))} <span>{t(bazaarKey('hot.subtitle'))}</span></h2>
        {metaText === null ? null : <div className="meta">{metaText}</div>}
      </div>
      <div className="hot-grid">
        {state === 'loading' ? <BazaarLoading className="hot-state" /> : null}
        {state === 'unavailable' ? (
          <div className="hot-state">
            <BazaarErrorState
              reasonKey={bazaarKey('state.hotUnavailable')}
              reasonParams={{ reason }}
              resolveText={t}
              onRetry={onRetry}
            />
          </div>
        ) : null}
        {/* state-ternary: reviewed — 榜单未抓到时的空态组件本身，卡片内容不在此分支 */}
        {state === 'empty' ? (
          <div className="hot-state">
            <BazaarEmptyState
              reasonKey={bazaarKey('state.hotNotCaptured')}
              resolveText={t}
              code="not-yet"
            />
          </div>
        ) : null}
        {/* state-ternary: reviewed — 读取成功但没有值得看的热点时的空态组件，不隐藏卡片内容 */}
        {state === 'available' && items.length === 0 ? (
          <div className="hot-state">
            <BazaarEmptyState
              reasonKey={bazaarKey('state.hotNoneMarket')}
              resolveText={t}
              code="nothing-in-window"
            />
          </div>
        ) : null}
        {items.length > 0 ? items.map((hot) => {
          const active = selectedHotKey === bazaarHotTopicKey(hot)
          const persistence = bazaarHotPersistenceText(hot.persistedDays, t)
          return (
            <button
              key={bazaarHotTopicKey(hot)}
              type="button"
              className={active ? 'hot-card active' : 'hot-card'}
              data-rank={String(hot.rank)}
              title={hot.tag}
              aria-pressed={active}
              onClick={() => onSelect(hot)}
            >
              <div className="toprow">
                <span className="rank">#{hot.rank}</span>
                {hot.discussing === null ? null : (
                  <span className="disc">{t(bazaarKey('hot.discussing'), { n: formatBazaarNumber(hot.discussing, time.locale) })}</span>
                )}
                {persistence === null ? null : <span className="age">{persistence}</span>}
                <span className="imp">{t(bazaarKey('hot.importance'), { n: hot.importance ?? dash })}</span>
              </div>
              <div className="title">{hot.tag}</div>
            </button>
          )
        }) : null}
      </div>
    </div>
  )
}
