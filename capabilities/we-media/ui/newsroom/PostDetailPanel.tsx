import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'

import { StepRail } from './StepRail'
import {
  newsroomKey,
  showGroupName,
  type NewsroomPostDetail,
  type NewsroomResolveText,
  type PostDetailView
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type PostDetailPanelProps = Readonly<{
  view: PostDetailView
  onRetry: () => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

function writerTextOf(post: NewsroomPostDetail, t: NewsroomResolveText): string {
  return post.writerName === undefined
    ? t(newsroomKey('detail.writerLine'))
    : t(newsroomKey('detail.writerValue'), { name: post.writerName })
}

function chipsOf(t: NewsroomResolveText, time: NewsroomTime, post: NewsroomPostDetail): ReactElement {
  if (post.boardState === 'published') {
    return (
      <div className="detail-chips">
        <span className="chip">{t(newsroomKey('detail.chipPublished'))}</span>
        <span className="chip">{t(newsroomKey('detail.chipUpdated'), { time: time.instant(post.updatedAt) })}</span>
        {showGroupName(post.groupName) ? <span className="chip">{post.groupName}</span> : null}
        <span className="chip">{t(newsroomKey('detail.chipWords'), { n: post.bodyChars })}</span>
      </div>
    )
  }
  return (
    <div className="detail-chips">
      <span className="chip live">{t(newsroomKey('detail.chipWriting'))}</span>
      <span className="chip">{t(newsroomKey('detail.chipUpdated'), { time: time.instant(post.updatedAt) })}</span>
      <span className="chip">{t(newsroomKey('detail.chipId'), { id: post.id })}</span>
      <span className="chip">{t(newsroomKey('detail.chipWords'), { n: post.bodyChars })}</span>
    </div>
  )
}

/**
 * 帖子详情块（在编 / 已发）——独立、宿主无关：只渲染 `.detail-body` 内容，外壳由宿主负责。
 * 页面第三列套 `.panel.detail`；殿 `postgen` 内容槽直接复用它。
 */
export function PostDetailPanel(props: PostDetailPanelProps): ReactElement {
  const { view, onRetry, resolveText: t, time } = props
  if (view.state === 'empty') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="empty"
          reasonCode="nothing-in-window"
          size="sm"
          productReason={{ key: 'pages.weMedia.newsroom.detail.empty', resolve: t }}
        />
      </div>
    )
  }
  if (view.state === 'loading') {
    return (
      <div className="detail-body detail-state">
        <LoadingState label={t(newsroomKey('loading'))} size="sm" />
      </div>
    )
  }
  if (view.state === 'board-unavailable') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="error"
          reasonCode="unreadable"
          size="sm"
          action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
          productReason={{ key: 'pages.weMedia.newsroom.detail.listError', resolve: t }}
        />
      </div>
    )
  }
  if (view.state === 'error') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="error"
          reasonCode="unreadable"
          size="sm"
          action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
          productReason={{ key: 'pages.weMedia.newsroom.detail.detailError', resolve: t }}
        />
      </div>
    )
  }
  const post = view.post
  const drafting = post.boardState === 'drafting'
  const titleEmpty = post.title.trim() === ''
  const bodyEmpty = post.bodyText.trim() === ''
  const title = titleEmpty
    ? t(newsroomKey(drafting ? 'detail.titleEmpty' : 'detail.untitled'))
    : post.title
  const bodyText = bodyEmpty
    ? t(newsroomKey(drafting && titleEmpty ? 'detail.bodyEmpty' : 'detail.bodyEmptyBody'))
    : post.bodyText
  return (
    <div className="detail-body">
      <div className="kicker">{t(newsroomKey(drafting ? 'detail.kickerWriting' : 'detail.kickerPublished'))}</div>
      <h3>{title}</h3>
      {chipsOf(t, time, post)}
      <div className="section">
        <h4>{t(newsroomKey(drafting ? 'detail.sectionBody' : 'detail.sectionBodyFinal'))}</h4>
        {drafting ? <p className="muted">{bodyText}</p> : <pre>{bodyText}</pre>}
      </div>
      <div className="section">
        <h4>{t(newsroomKey('detail.sectionWriter'))}</h4>
        <p className="muted">{writerTextOf(post, t)}</p>
      </div>
      <StepRail activeIndex={drafting ? view.activeStep : -1} resolveText={t} />
    </div>
  )
}
