import type { ReactElement } from 'react'

import {
  bazaarHotKindText,
  bazaarKey,
  bazaarLatestPatrolInterpretation,
  formatBazaarNumber,
  type BazaarResolveText,
  type BazaarSelection,
  type BazaarStaticSnapshot
} from './bazaarModel'
import { NewsDetail } from './NewsDetail'
import type { BazaarTime } from './bazaarTime'

export type DetailPanelProps = Readonly<{
  snapshot: BazaarStaticSnapshot
  selection: BazaarSelection
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/** 右栏：热点详情 / 新闻详情 / 初始空态。 */
export function DetailPanel(props: DetailPanelProps): ReactElement {
  const { snapshot, selection, resolveText: t, time } = props
  if (selection.kind === 'hot') {
    const hot = snapshot.hotTopics.find((item) => item.rank === selection.rank)
    if (hot === undefined) {
      return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('detail.empty'))}</div></section>
    }
    const kind = bazaarHotKindText(hot.eventKind, t)
    const fallback = bazaarLatestPatrolInterpretation(snapshot)
    const interpretation = hot.interpretation || fallback
    const dash = t(bazaarKey('common.dash'))
    return (
      <section className="panel detail">
        <div className="detail-body">
          <div className="kicker">{t(bazaarKey('hot.kicker'), { rank: hot.rank })}</div>
          <h3>{hot.tag}</h3>
          <div className="detail-chips">
            <span className="chip">{t(bazaarKey('hot.importance'), { n: hot.importance ?? dash })}</span>
            <span className="chip">
              {t(bazaarKey('hot.discussing'), { n: formatBazaarNumber(hot.discussing, time.locale) })}
            </span>
            {kind === '' ? null : <span className="chip">{kind}</span>}
            <span className="chip">{t(bazaarKey('slip.captured'), { time: time.fullMinute(snapshot.meta.hotCapturedAt) })}</span>
          </div>
          <div className="section">
            <h4>{t(bazaarKey('hot.interpretation'))}</h4>
            <pre>{interpretation === '' ? t(bazaarKey('hot.noInterpretation')) : interpretation}</pre>
          </div>
          {hot.url ? (
            <div className="section">
              <h4>{t(bazaarKey('hot.link'))}</h4>
              <p><a href={hot.url} target="_blank" rel="noreferrer">{t(bazaarKey('hot.openTopic'))}</a></p>
            </div>
          ) : null}
        </div>
      </section>
    )
  }
  if (selection.kind === 'news') {
    const news = snapshot.news.find((item) => item.id === selection.id)
    if (news === undefined) {
      return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('detail.empty'))}</div></section>
    }
    return (
      <section className="panel detail">
        <div className="detail-body">
          <NewsDetail item={news} resolveText={t} time={time} />
        </div>
      </section>
    )
  }
  return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('detail.empty'))}</div></section>
}
