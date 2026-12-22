import type { ReactElement } from 'react'

import { StepRail } from './StepRail'
import {
  newsroomKey,
  postById,
  showGroupName,
  type NewsroomResolveText,
  type NewsroomSelection,
  type NewsroomStaticPost,
  type NewsroomStaticSnapshot
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type PostDetailPanelProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  selection: NewsroomSelection
  stepIndex: number
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

function chipsOf(t: NewsroomResolveText, time: NewsroomTime, post: NewsroomStaticPost): { updated: string; id: string } {
  return {
    updated: t(newsroomKey('detail.chipUpdated'), { time: time.instant(post.updatedAt) }),
    id: t(newsroomKey('detail.chipId'), { id: post.id })
  }
}

/**
 * 帖子详情块（在编 / 已发）——独立、宿主无关：
 * 页面第三列用 `.panel.detail` 包它；数据阶段可原样放进殿抽屉。
 */
export function PostDetailPanel(props: PostDetailPanelProps): ReactElement {
  const { snapshot, selection, stepIndex, resolveText: t, time } = props
  if (selection.kind === 'none') {
    return <div className="detail-empty">{t(newsroomKey('detail.empty'))}</div>
  }
  if (selection.kind === 'writing') {
    const post = postById(snapshot.writing, selection.id)
    if (post === undefined) return <div className="detail-empty">{t(newsroomKey('detail.empty'))}</div>
    const chips = chipsOf(t, time, post)
    const emptyBody = post.bodyText.trim() === ''
    const title = post.title.trim() !== '' ? post.title : t(newsroomKey('detail.titleEmpty'))
    return (
      <div className="detail-body">
        <div className="kicker">{t(newsroomKey('detail.kickerWriting'))}</div>
        <h3>{title}</h3>
        <div className="detail-chips">
          <span className="chip live">{t(newsroomKey('detail.chipWriting'))}</span>
          <span className="chip">{chips.updated}</span>
          <span className="chip">{chips.id}</span>
        </div>
        <div className="section">
          <h4>{t(newsroomKey('detail.sectionBody'))}</h4>
          <p className="muted">{emptyBody ? t(newsroomKey('detail.bodyEmpty')) : post.bodyText}</p>
        </div>
        <div className="section">
          <h4>{t(newsroomKey('detail.sectionWriter'))}</h4>
          <p className="muted">{t(newsroomKey('detail.writerLine'))}</p>
        </div>
        <StepRail activeIndex={stepIndex} resolveText={t} />
      </div>
    )
  }
  if (selection.kind === 'published') {
    const post = postById(snapshot.published, selection.id)
    if (post === undefined) return <div className="detail-empty">{t(newsroomKey('detail.empty'))}</div>
    const chips = chipsOf(t, time, post)
    const title = post.title !== '' ? post.title : t(newsroomKey('detail.untitled'))
    const isFeatured = post.id === snapshot.featured.basedOnPostId
    return (
      <div className="detail-body">
        <div className="kicker">{t(newsroomKey('detail.kickerPublished'))}</div>
        <h3>{title}</h3>
        <div className="detail-chips">
          <span className="chip">{t(newsroomKey('detail.chipPublished'))}</span>
          <span className="chip">{chips.updated}</span>
          {showGroupName(post.groupName) ? <span className="chip">{post.groupName}</span> : null}
          <span className="chip">{t(newsroomKey('detail.chipWords'), { n: post.bodyLen })}</span>
        </div>
        <div className="section">
          <h4>{t(newsroomKey('detail.sectionBodyFinal'))}</h4>
          <pre>{post.bodyText}</pre>
        </div>
        <div className="section">
          <h4>{t(newsroomKey('detail.sectionWriter'))}</h4>
          <p className="muted">{t(newsroomKey('detail.writerLine'))}</p>
        </div>
        <StepRail activeIndex={isFeatured ? stepIndex : -1} resolveText={t} />
      </div>
    )
  }
  return <div className="detail-empty">{t(newsroomKey('detail.empty'))}</div>
}
