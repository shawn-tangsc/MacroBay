import type { ReactElement } from 'react'

import { LoadingSpinner, LoadingState } from '@platform/ui/components/loading'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'

import type { PostBoardListCounts } from '../../contracts/postBoardList'
import {
  newsroomKey,
  showGroupName,
  type NewsroomBoardRow,
  type NewsroomListState,
  type NewsroomResolveText
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type PublishedPanelProps = Readonly<{
  state: NewsroomListState
  counts: PostBoardListCounts
  selectedId?: string
  sendingIds: ReadonlySet<string>
  sendErrors: Readonly<Record<string, 'failed' | 'no-channel'>>
  onSelect: (row: NewsroomBoardRow) => void
  onSend: (row: NewsroomBoardRow) => void
  onRetry: () => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

type PublishedGroup = Readonly<{ dayKey: string; first: NewsroomBoardRow; posts: readonly NewsroomBoardRow[] }>

function groupByReaderDay(posts: readonly NewsroomBoardRow[], dayKeyOf: (iso: string) => string): readonly PublishedGroup[] {
  const groups: PublishedGroup[] = []
  for (const post of posts) {
    const dayKey = dayKeyOf(post.updatedAt)
    const last = groups[groups.length - 1]
    if (last !== undefined && last.dayKey === dayKey) {
      groups[groups.length - 1] = { ...last, posts: [...last.posts, post] }
    } else {
      groups.push({ dayKey, first: post, posts: [post] })
    }
  }
  return groups
}

/** 成稿与已发（§9.34）：两态混排、新 → 旧、按读者本地日期分组；成稿行尾有独立「发送」按钮。 */
export function PublishedPanel(props: PublishedPanelProps): ReactElement {
  const { state, counts, selectedId, sendingIds, sendErrors, onSelect, onSend, onRetry, resolveText: t, time } = props
  const list = state.state === 'ready' ? state.rows : []
  const groups = groupByReaderDay(list, time.dayKey)
  const latest = list[0]
  const meta = state.state === 'ready'
    ? t(newsroomKey('published.meta'), {
      ready: counts.ready,
      published: counts.published,
      time: latest === undefined ? t(newsroomKey('dash')) : time.instant(latest.updatedAt)
    })
    : ''
  return (
    <div className="panel news-panel">
      <div className="panel-h">
        <h2>{t(newsroomKey('published.title'))} <span>{t(newsroomKey('published.sub'))}</span></h2>
        <div className="news-tools">
          <div className="meta">{meta}</div>
        </div>
      </div>
      {state.state === 'ready' && state.refreshStale === true
        ? <RefreshStaleLine resolveText={t} onRetry={onRetry} />
        : null}
      <div className="news-list" id="pubList">
        {state.state === 'loading' ? (
          <LoadingState label={t(newsroomKey('loading'))} size="sm" />
        ) : state.state === 'error' ? (
          <StateView
            state="error"
            reasonCode="unreadable"
            size="sm"
            action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
            productReason={{ key: 'pages.weMedia.newsroom.detail.listError', resolve: t }}
          />
        ) : list.length === 0 ? (
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="sm"
            productReason={{ key: 'pages.weMedia.newsroom.published.empty', resolve: t }}
          />
        ) : (
          groups.flatMap((group) => {
            const sep = (
              <div className="daysep" key={`day-${group.dayKey}`}>
                {time.dayLabel(group.first.updatedAt, t)}
              </div>
            )
            const rows = group.posts.map((row) => {
              const active = selectedId === row.postId
              const title = row.title.trim() !== '' ? row.title : t(newsroomKey('published.untitled'))
              const ready = row.boardState === 'ready'
              const sending = sendingIds.has(row.postId)
              const error = sendErrors[row.postId]
              return (
                <div key={row.postId} className={`news-item${active ? ' active' : ''}`} data-post-id={row.postId}>
                  <button
                    type="button"
                    className="news-item-main"
                    aria-pressed={active}
                    onClick={() => { onSelect(row) }}
                  >
                    <div className="when">
                      {time.date(row.updatedAt)}<br />{time.timeOfDay(row.updatedAt)}
                    </div>
                    <div>
                      <div className="ttl">{title}</div>
                      <div className="meta">
                        <span className={`badge-pol ${ready ? 'ready' : 'published'}`}>
                          {t(newsroomKey(ready ? 'published.badgeReady' : 'published.badge'))}
                        </span>
                        {showGroupName(row.groupName) ? <span>{row.groupName}</span> : null}
                        <span>{t(newsroomKey('published.words'), { n: row.bodyChars })}</span>
                      </div>
                    </div>
                  </button>
                  {ready ? (
                    <button
                      type="button"
                      className="news-send"
                      disabled={sending}
                      aria-busy={sending ? 'true' : undefined}
                      aria-label={sending ? t(newsroomKey('loading')) : t(newsroomKey('published.send'))}
                      onClick={() => { onSend(row) }}
                    >
                      {sending ? <LoadingSpinner size="sm" /> : t(newsroomKey('published.send'))}
                    </button>
                  ) : null}
                  {error === undefined ? null : (
                    <div className="news-send-error" role="status">
                      {t(newsroomKey(error === 'no-channel' ? 'published.sendNoChannel' : 'published.sendFailed'))}
                    </div>
                  )}
                </div>
              )
            })
            return [sep, ...rows]
          })
        )}
      </div>
    </div>
  )
}
