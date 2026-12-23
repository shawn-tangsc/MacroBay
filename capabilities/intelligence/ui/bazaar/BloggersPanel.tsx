import { useState, type ReactElement } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import { BazaarEmptyState, BazaarErrorState, BazaarLoading } from './BazaarStatus'
import {
  BAZAAR_BLOGGER_TEXT_LIMIT,
  isHttpBloggerUrl,
  type BazaarBloggerFeed
} from './bloggersModel'
import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

export type BloggersPanelProps = Readonly<{
  feed: BazaarBloggerFeed
  failureReason: string | null
  failureNeedsRestart: boolean
  onRetry: () => void
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/**
 * 中列第三块：博主帖（白名单博主观点帖，独立滚动；不评分/不判读/不触发/不推送）。
 * 每张卡只有 @handle、时间、正文（默认 3 行截断，展开/收起原地进行）、原帖外链；无头像/互动数/分析字段。
 */
export function BloggersPanel(props: BloggersPanelProps): ReactElement {
  const { feed, failureReason, failureNeedsRestart, onRetry, resolveText: t, time } = props
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (id: string): void => {
    setExpanded((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const reason = failureReason ?? resolveStateViewText(time.language, 'ui.state.error.reason.unreadable')
  const unreadableText = resolveStateViewText(time.language, 'ui.state.error')
  return (
    <div className="panel blogger-panel">
      <div className="panel-h">
        <h2>{t(bazaarKey('bloggers.title'))} <span>{t(bazaarKey('bloggers.subtitle'))}</span></h2>
      </div>
      <div className="blogger-list">
        {feed.state === 'loading' ? (
          <div className="blogger-state"><BazaarLoading /></div>
        ) : null}
        {feed.state === 'unavailable' ? (
          <div className="blogger-state">
            <BazaarErrorState
              reasonKey={bazaarKey('bloggers.unavailable')}
              reasonParams={{ reason }}
              resolveText={t}
              onRetry={onRetry}
              needsRestart={failureNeedsRestart}
            />
          </div>
        ) : null}
        {feed.state === 'empty' ? (
          <div className="blogger-state">
            <BazaarEmptyState
              reasonKey={bazaarKey('bloggers.emptyNoPosts')}
              resolveText={t}
              code="nothing-in-window"
            />
          </div>
        ) : null}
        {feed.state === 'available' ? feed.items.map((post) => {
          const isExpanded = expanded.has(post.id)
          const textAvailable = post.textState === 'available'
          const long = textAvailable && post.text.length > 70
          const handle = post.handle.startsWith('@') ? post.handle : `@${post.handle}`
          return (
            <article key={post.id} className={isExpanded ? 'blogger-card expanded' : 'blogger-card'} data-blogger-id={post.id}>
              <div className="blogger-head">
                <span className="blogger-handle">{handle}</span>
                <span className="blogger-time">{time.dateTime(post.postedAt)}</span>
              </div>
              <div className="blogger-text">
                {textAvailable ? post.text : <span className="blogger-unreadable">{unreadableText}</span>}
                {textAvailable && isExpanded && post.truncated === true ? (
                  <span className="blogger-truncated">{t(bazaarKey('bloggers.truncated'), { n: BAZAAR_BLOGGER_TEXT_LIMIT })}</span>
                ) : null}
              </div>
              <div className="blogger-foot">
                {long ? (
                  <button
                    type="button"
                    className="blogger-toggle"
                    aria-expanded={isExpanded}
                    onClick={() => toggle(post.id)}
                  >
                    {t(bazaarKey(isExpanded ? 'bloggers.collapse' : 'bloggers.expand'))}
                  </button>
                ) : <span />}
                {isHttpBloggerUrl(post.url) ? (
                  <a className="blogger-link" href={post.url} target="_blank" rel="noreferrer">
                    {t(bazaarKey('bloggers.original'))}
                  </a>
                ) : null}
              </div>
            </article>
          )
        }) : null}
      </div>
    </div>
  )
}
