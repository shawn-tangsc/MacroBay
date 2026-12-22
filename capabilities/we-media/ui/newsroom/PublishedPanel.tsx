import type { ReactElement } from 'react'

import {
  newsroomKey,
  showGroupName,
  type NewsroomResolveText,
  type NewsroomSelection,
  type NewsroomStaticPost,
  type NewsroomStaticSnapshot
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type PublishedPanelProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  selection: NewsroomSelection
  onSelect: (post: NewsroomStaticPost) => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

type PublishedGroup = Readonly<{ dayKey: string; first: NewsroomStaticPost; posts: readonly NewsroomStaticPost[] }>

function groupByReaderDay(posts: readonly NewsroomStaticPost[], dayKeyOf: (iso: string) => string): readonly PublishedGroup[] {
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

/** 已发成帖：按更新时间新 → 旧、按读者本地日期分组；筛选条按静态还原口径整条不渲染。 */
export function PublishedPanel(props: PublishedPanelProps): ReactElement {
  const { snapshot, selection, onSelect, resolveText: t, time } = props
  const list = snapshot.published
  const groups = groupByReaderDay(list, time.dayKey)
  const latest = list[0]
  return (
    <div className="panel news-panel">
      <div className="panel-h">
        <h2>{t(newsroomKey('published.title'))} <span>{t(newsroomKey('published.sub'))}</span></h2>
        <div className="news-tools">
          <div className="meta">
            {t(newsroomKey('published.meta'), {
              n: list.length,
              time: latest === undefined ? '' : time.instant(latest.updatedAt)
            })}
          </div>
        </div>
      </div>
      <div className="news-list" id="pubList">
        {list.length === 0 ? (
          <div className="detail-empty">{t(newsroomKey('published.empty'))}</div>
        ) : (
          groups.flatMap((group) => {
            const sep = (
              <div className="daysep" key={`day-${group.dayKey}`}>
                {time.dayLabel(group.first.updatedAt, t)}
              </div>
            )
            const rows = group.posts.map((post) => {
              const active = selection.kind === 'published' && selection.id === post.id
              const title = post.title !== '' ? post.title : t(newsroomKey('published.untitled'))
              return (
                <button
                  key={post.id}
                  type="button"
                  className={`news-item${active ? ' active' : ''}`}
                  aria-pressed={active}
                  onClick={() => { onSelect(post) }}
                >
                  <div className="when">
                    {time.date(post.updatedAt)}<br />{time.timeOfDay(post.updatedAt)}
                  </div>
                  <div>
                    <div className="ttl">{title}</div>
                    <div className="meta">
                      <span className="badge-pol published">{t(newsroomKey('published.badge'))}</span>
                      {showGroupName(post.groupName) ? <span>{post.groupName}</span> : null}
                      <span>{t(newsroomKey('published.words'), { n: post.bodyLen })}</span>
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
