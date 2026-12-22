import type { ReactElement } from 'react'

import {
  newsroomKey,
  shortId,
  type NewsroomResolveText,
  type NewsroomSelection,
  type NewsroomStaticPost,
  type NewsroomStaticSnapshot
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type WritingPanelProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  selection: NewsroomSelection
  onSelect: (post: NewsroomStaticPost) => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

/** 在编订单：两列网格；标题/正文为空不编造。 */
export function WritingPanel(props: WritingPanelProps): ReactElement {
  const { snapshot, selection, onSelect, resolveText: t, time } = props
  const list = snapshot.writing
  return (
    <div className="panel hot-panel">
      <div className="panel-h">
        <h2>{t(newsroomKey('writing.title'))} <span>{t(newsroomKey('writing.sub'))}</span></h2>
        <div className="meta">
          {t(newsroomKey('writing.meta'), {
            n: list.length,
            time: time.instant(snapshot.meta.exportedAt)
          })}
        </div>
      </div>
      <div className="hot-grid" id="writingGrid">
        {list.length === 0 ? (
          <div className="detail-empty">{t(newsroomKey('writing.empty'))}</div>
        ) : (
          list.map((post) => {
            const active = selection.kind === 'writing' && selection.id === post.id
            const title = post.title.trim() !== '' ? post.title : t(newsroomKey('writing.titleEmpty'))
            return (
              <button
                key={post.id}
                type="button"
                className={`hot-card${active ? ' active' : ''}`}
                aria-pressed={active}
                onClick={() => { onSelect(post) }}
              >
                <div className="toprow">
                  <span className="rank">{t(newsroomKey('writing.rank'))}</span>
                  <span className="kind">{t(newsroomKey('writing.kind'))}</span>
                  <span className="imp">{t(newsroomKey('writing.words'), { n: post.bodyLen })}</span>
                </div>
                <div className="title">{title}</div>
                <div className="foot">
                  <span>{t(newsroomKey('writing.idPrefix'))}<b>{shortId(post.id)}</b></span>
                  <span>{t(newsroomKey('writing.updatedPrefix'))}{time.instant(post.updatedAt)}</span>
                </div>
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
