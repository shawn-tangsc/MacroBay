import type { ReactElement } from 'react'

import {
  BAZAAR_WINDOWS,
  bazaarKey,
  bazaarNewsKindText,
  bazaarSourceText,
  type BazaarNewsItem,
  type BazaarResolveText,
  type BazaarStaticSnapshot,
  type BazaarWindowId
} from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

export type NewsFlowPanelProps = Readonly<{
  snapshot: BazaarStaticSnapshot
  items: readonly BazaarNewsItem[]
  window: BazaarWindowId
  onWindowChange: (window: BazaarWindowId) => void
  selectedId: string | null
  onSelect: (id: string) => void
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

/** 中列下半：舆情流水（窗口五档筛选 + 按日分组的新闻行）。 */
export function NewsFlowPanel(props: NewsFlowPanelProps): ReactElement {
  const { snapshot, items, window, onWindowChange, selectedId, onSelect, resolveText: t, time } = props
  const { meta } = snapshot
  const metaText = t(bazaarKey('news.meta'), {
    count: meta.sentimentCount,
    time: time.dateTime(meta.newsNewestPublishedAt)
  })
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
          <div className="meta">{metaText}</div>
        </div>
      </div>
      <div className="news-list">
        {items.length === 0 ? <div className="detail-empty">{t(bazaarKey('news.emptyFiltered'))}</div> : null}
        {groups.map((group) => (
          <div key={group.key === '' ? 'unknown' : group.key}>
            {group.label === '' ? null : <div className="daysep">{group.label}</div>}
            {group.items.map((item) => {
              const active = selectedId === item.id
              const kind = bazaarNewsKindText(item.eventKind, t)
              const source = bazaarSourceText(item.source, t)
              return (
                <button
                  key={item.id}
                  type="button"
                  className={active ? 'news-item active' : 'news-item'}
                  data-id={item.id}
                  aria-pressed={active}
                  onClick={() => onSelect(item.id)}
                >
                  <div className="when">
                    {time.listDay(item.publishedAt)}
                    <br />
                    {time.listTime(item.publishedAt)}
                  </div>
                  <div>
                    <div className="ttl">{item.title}</div>
                    <div className="meta">
                      {kind === '' ? null : <span className="badge-kind">{kind}</span>}
                      {source === '' ? null : <span>{source}</span>}
                      {item.symbols.length === 0 ? null : <span>{item.symbols.join(' · ')}</span>}
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
