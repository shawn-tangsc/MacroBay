import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'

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
  selectedId?: string
  onSelect: (row: NewsroomBoardRow) => void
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

/** 已发成帖：新 → 旧、按读者本地日期分组；加载/空/读不到三态放内容区；含「申猴」群名整枚隐藏。 */
export function PublishedPanel(props: PublishedPanelProps): ReactElement {
  const { state, selectedId, onSelect, onRetry, resolveText: t, time } = props
  const list = state.state === 'ready' ? state.rows : []
  const groups = groupByReaderDay(list, time.dayKey)
  const latest = list[0]
  const meta = state.state === 'ready'
    ? t(newsroomKey('published.meta'), {
      n: list.length,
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
              return (
                <button
                  key={row.postId}
                  type="button"
                  className={`news-item${active ? ' active' : ''}`}
                  aria-pressed={active}
                  onClick={() => { onSelect(row) }}
                >
                  <div className="when">
                    {time.date(row.updatedAt)}<br />{time.timeOfDay(row.updatedAt)}
                  </div>
                  <div>
                    <div className="ttl">{title}</div>
                    <div className="meta">
                      <span className="badge-pol published">{t(newsroomKey('published.badge'))}</span>
                      {showGroupName(row.groupName) ? <span>{row.groupName}</span> : null}
                      <span>{t(newsroomKey('published.words'), { n: row.bodyChars })}</span>
                    </div>
                  </div>
                </button>
              )
            })
            return [sep, ...rows]
          })
        )}
      </div>
    </div>
  )
}
