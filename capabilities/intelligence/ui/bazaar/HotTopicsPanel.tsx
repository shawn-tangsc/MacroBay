import type { ReactElement } from 'react'

import {
  bazaarHotKindText,
  bazaarKey,
  formatBazaarNumber,
  type BazaarResolveText,
  type BazaarStaticSnapshot
} from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

export type HotTopicsPanelProps = Readonly<{
  snapshot: BazaarStaticSnapshot
  selectedRank: number | null
  onSelect: (rank: number) => void
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/** 中列上半：热点追踪（10 张卡 + 抓取/过期头行）。 */
export function HotTopicsPanel(props: HotTopicsPanelProps): ReactElement {
  const { snapshot, selectedRank, onSelect, resolveText: t, time } = props
  const { meta } = snapshot
  const dash = t(bazaarKey('common.dash'))
  const metaText = t(bazaarKey('hot.meta'), {
    time: time.fullMinute(meta.hotCapturedAt),
    count: meta.hotCount
  }) + (meta.hotExpired ? t(bazaarKey('hot.expired')) : '')
  return (
    <div className="panel hot-panel">
      <div className="panel-h">
        <h2>{t(bazaarKey('hot.title'))} <span>{t(bazaarKey('hot.subtitle'))}</span></h2>
        <div className="meta">{metaText}</div>
      </div>
      <div className="hot-grid">
        {snapshot.hotTopics.map((hot) => {
          const active = selectedRank === hot.rank
          const kind = bazaarHotKindText(hot.eventKind, t)
          return (
            <button
              key={hot.rank}
              type="button"
              className={active ? 'hot-card active' : 'hot-card'}
              data-rank={String(hot.rank)}
              aria-pressed={active}
              onClick={() => onSelect(hot.rank)}
            >
              <div className="toprow">
                <span className="rank">#{hot.rank}</span>
                {kind === '' ? null : <span className="kind">{kind}</span>}
                <span className="imp">{t(bazaarKey('hot.importance'), { n: hot.importance ?? dash })}</span>
              </div>
              <div className="title">{hot.tag}</div>
              <div className="foot">
                <span>{t(bazaarKey('hot.discussing'), { n: formatBazaarNumber(hot.discussing, time.locale) })}</span>
                {hot.coin === null || hot.coin === '' ? null : (
                  <span>{hot.coin} {hot.change ?? ''}</span>
                )}
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}
