import type { ReactElement } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import {
  BAZAAR_WINDOWS,
  bazaarAnalysisTag,
  bazaarKey,
  bazaarNewsKindText,
  bazaarSourceText,
  type BazaarNewsItem,
  type BazaarResolveText,
  type BazaarWindowId
} from './bazaarModel'
import { BazaarEmptyState, BazaarErrorState, BazaarLoading } from './BazaarStatus'
import type { BazaarLoadState } from './bazaarLiveData'
import type { BazaarTime } from './bazaarTime'

export type NewsFlowPanelProps = Readonly<{
  items: readonly BazaarNewsItem[]
  state: BazaarLoadState
  newestAt: string | null
  window: BazaarWindowId
  onWindowChange: (window: BazaarWindowId) => void
  selectedId: string | null
  onSelect: (id: string) => void
  onRetry: () => void
  failureReason: string | null
  failureNeedsRestart: boolean
  resolveText: BazaarResolveText
  time: BazaarTime
}>

type NewsGroup = Readonly<{ key: string; label: string; items: readonly BazaarNewsItem[] }>

function groupByDay(items: readonly BazaarNewsItem[], time: BazaarTime, resolveText: BazaarResolveText): readonly NewsGroup[] {
  const groups: { key: string; label: string; items: BazaarNewsItem[] }[] = []
  for (const item of items) {
    const key = time.dayKey(item.publishedAt)
    const existing = groups.find((group) => group.key === key)
    if (existing !== undefined) {
      existing.items.push(item)
      continue
    }
    groups.push({ key, label: key === '' ? '' : time.dayLabel(item.publishedAt, resolveText), items: [item] })
  }
  return groups
}

/** 中列下半：舆情流水（窗口五档服务侧筛选 + 按读者时区日键分组的紧凑新闻行）。 */
export function NewsFlowPanel(props: NewsFlowPanelProps): ReactElement {
  const {
    items, state, newestAt, window, onWindowChange, selectedId, onSelect, onRetry,
    failureReason, failureNeedsRestart, resolveText: t, time
  } = props
  const reason = failureReason ?? resolveStateViewText(time.language, 'ui.state.error.reason.unreadable')
  const metaText = state === 'available' && newestAt !== null
    ? t(bazaarKey('news.meta'), {
      count: items.length,
      time: time.dateTime(newestAt)
    })
    : null
  const groups = groupByDay(items, time, t)
  return (
    <div className="panel news-panel">
      <div className="panel-h">
        <h2>{t(bazaarKey('news.title'))} <span>{t(bazaarKey('news.subtitle'))}</span></h2>
        <div className="news-tools">
          <div className="filters" role="group" aria-label={t(bazaarKey('news.windowGroup'))}>
            {BAZAAR_WINDOWS.map((id) => {
              const on = window === id
              return (
                <button
                  key={id}
                  type="button"
                  className={on ? 'on' : undefined}
                  data-window={id}
                  aria-pressed={on}
                  onClick={() => onWindowChange(id)}
                >
                  {t(bazaarKey(`news.windows.${id}`))}
                </button>
              )
            })}
          </div>
          {metaText === null ? null : <div className="meta">{metaText}</div>}
        </div>
      </div>
      <div className="news-list">
        {state === 'loading' ? <BazaarLoading fill /> : null}
        {state === 'unavailable' ? (
          <BazaarErrorState
            reasonKey={bazaarKey('state.listUnavailable')}
            reasonParams={{ reason }}
            resolveText={t}
            onRetry={onRetry}
            needsRestart={failureNeedsRestart}
          />
        ) : null}
        {/* state-ternary: reviewed — 读取成功但整个窗口无条目时的空态组件本身，列表内容不在此分支 */}
        {state === 'empty' ? (
          <BazaarEmptyState
            reasonKey={bazaarKey('state.windowEmpty')}
            resolveText={t}
            code="nothing-in-window"
          />
        ) : null}
        {/* state-ternary: reviewed — 只在读取成功且窗口内确实 0 条时给一句附注，不决定列表内容画不画 */}
        {state === 'available' && items.length === 0 ? (
          <div className="detail-empty">{t(bazaarKey('news.emptyFiltered'))}</div>
        ) : null}
        {groups.length > 0 ? groups.map((group) => (
          <div key={group.key === '' ? 'unknown' : group.key}>
            {group.label === '' ? null : <div className="daysep">{group.label}</div>}
            {group.items.map((item) => {
              const active = selectedId === item.id
              const kind = bazaarNewsKindText(item.eventKind, t)
              const source = bazaarSourceText(item.source, t)
              const tag = bazaarAnalysisTag(item.autoAnalysis, t)
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? 'news-item active' : 'news-item'}
                  data-id={item.id}
                  aria-pressed={active}
                  onClick={() => onSelect(item.id)}
                >
                  <div className="when">{time.listTime(item.publishedAt)}</div>
                  <div>
                    <div className="ttl">{item.title}</div>
                    <div className="meta">
                      {tag === null ? null : (
                        <span
                          className={`analysis-tag analysis-tag--${tag.tone}`}
                          aria-label={tag.aria}
                          {...(tag.title === null ? {} : { title: tag.title })}
                        >
                          {tag.label}
                        </span>
                      )}
                      {kind === '' ? null : <span className="badge-kind">{kind}</span>}
                      {source === '' ? null : <span>{source}</span>}
                      {item.symbols.length === 0 ? null : <span>{item.symbols.join(' · ')}</span>}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        )) : null}
      </div>
    </div>
  )
}
