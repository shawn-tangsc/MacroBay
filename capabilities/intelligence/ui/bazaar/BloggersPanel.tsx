import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import { BazaarEmptyState, BazaarErrorState, BazaarLoading } from './BazaarStatus'
import {
  BAZAAR_BLOGGER_TEXT_LIMIT,
  isHttpBloggerUrl,
  type BazaarBloggerFeed,
  type BazaarBloggerPost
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
 * 正文在 3 行 clamp 下是否真的被截掉：以实际布局为准，不看字数。
 * 3 行内已放得下的帖不出「展开全文」，否则按钮点了看不到更多正文。
 */
export function isBloggerTextClipped(node: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'>): boolean {
  return node.scrollHeight > node.clientHeight + 1
}

type BloggerCardProps = Readonly<{
  post: BazaarBloggerPost
  expanded: boolean
  onToggle: (id: string) => void
  resolveText: BazaarResolveText
  time: BazaarTime
  unreadableText: string
}>

function BloggerCard(props: BloggerCardProps): ReactElement {
  const { post, expanded: isExpanded, onToggle, resolveText: t, time, unreadableText } = props
  const textRef = useRef<HTMLDivElement | null>(null)
  const [clipped, setClipped] = useState(false)
  const textAvailable = post.textState === 'available'

  useLayoutEffect(() => {
    const node = textRef.current
    if (node === null) return
    // 展开时 clamp 已取消，量出来永远不溢出；保留收起时测得的结果，收起后再重测。
    if (isExpanded) return
    const measure = (): void => {
      setClipped(isBloggerTextClipped(node))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => { observer.disconnect() }
  }, [isExpanded, post.text, textAvailable])

  const handle = post.handle.startsWith('@') ? post.handle : `@${post.handle}`
  const showToggle = textAvailable && clipped
  return (
    <article className={isExpanded ? 'blogger-card expanded' : 'blogger-card'} data-blogger-id={post.id}>
      <div className="blogger-head">
        <span className="blogger-handle">{handle}</span>
        <span className="blogger-time">{time.dateTime(post.postedAt)}</span>
      </div>
      <div className="blogger-text" ref={textRef}>
        {textAvailable ? post.text : <span className="blogger-unreadable">{unreadableText}</span>}
        {textAvailable && isExpanded && post.truncated === true ? (
          <span className="blogger-truncated">{t(bazaarKey('bloggers.truncated'), { n: BAZAAR_BLOGGER_TEXT_LIMIT })}</span>
        ) : null}
      </div>
      <div className="blogger-foot">
        {showToggle ? (
          <button
            type="button"
            className="blogger-toggle"
            aria-expanded={isExpanded}
            onClick={() => onToggle(post.id)}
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
}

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
        {feed.state === 'available' ? feed.items.map((post) => (
          <BloggerCard
            key={post.id}
            post={post}
            expanded={expanded.has(post.id)}
            onToggle={toggle}
            resolveText={t}
            time={time}
            unreadableText={unreadableText}
          />
        )) : null}
      </div>
    </div>
  )
}
