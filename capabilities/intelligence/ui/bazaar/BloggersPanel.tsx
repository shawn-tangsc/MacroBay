import type { ReactElement } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import { BazaarEmptyState, BazaarErrorState, BazaarLoading } from './BazaarStatus'
import { BloggerMetricsRow } from './BloggerMetricsRow'
import {
  bloggerDisplayNameOf,
  isHttpBloggerUrl,
  type BazaarBloggerFeed,
  type BazaarBloggerPost
} from './bloggersModel'
import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarBloggerCollectionMeta } from './bazaarSourceHealth'
import type { BazaarTime } from './bazaarTime'

export type BloggersPanelProps = Readonly<{
  feed: BazaarBloggerFeed
  /** 标题栏右侧来源状态：loading 为 hidden（不渲染 meta）。 */
  collectionMeta: BazaarBloggerCollectionMeta
  failureReason: string | null
  failureNeedsRestart: boolean
  onRetry: () => void
  resolveText: BazaarResolveText
  time: BazaarTime
  /** 当前选中的博主帖 id；与热点/新闻共用一个 selection，互斥。 */
  selectedId: string | null
  onSelect: (id: string) => void
}>

type BloggerCardProps = Readonly<{
  post: BazaarBloggerPost
  selected: boolean
  onSelect: (id: string) => void
  resolveText: BazaarResolveText
  time: BazaarTime
  unreadableText: string
}>

function BloggerCard(props: BloggerCardProps): ReactElement {
  const { post, selected, onSelect, resolveText: t, time, unreadableText } = props
  const textAvailable = post.textState === 'available'
  const name = bloggerDisplayNameOf(post)
  const displayName = post.displayName?.trim() ?? ''
  const description = post.description?.trim() ?? ''
  const ariaLabel = displayName !== ''
    ? t(bazaarKey('bloggers.openItem'), { handle: name }).replace(`@${name}`, name)
    : t(bazaarKey('bloggers.openItem'), { handle: post.handle.trim().replace(/^@/u, '') })
  return (
    <article className={selected ? 'blogger-card active' : 'blogger-card'} data-blogger-id={post.id}>
      <button
        type="button"
        className="blogger-open"
        data-select={post.id}
        aria-pressed={selected}
        aria-label={ariaLabel}
        onClick={() => onSelect(post.id)}
      />
      <div className="blogger-head">
        <span className="blogger-handle">{name}</span>
        {description !== '' ? <span className="blogger-description">{description}</span> : null}
        <span className="blogger-time">{time.dateTime(post.postedAt)}</span>
      </div>
      <div className="blogger-text">
        {textAvailable ? post.text : <span className="blogger-unreadable">{unreadableText}</span>}
      </div>
      <BloggerMetricsRow metrics={post.metrics} time={time} resolveText={t} />
      <div className="blogger-foot">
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
 * 每张卡只有博主显示名（缺则 @handle）、时间、正文（固定 3 行截断，列表里没有展开/收起）、原帖外链；无头像/互动数/分析字段。
 * 除「原帖」外链外，整卡由覆盖按钮选中，详情区看全文（与热点/新闻互斥）。
 */
export function BloggersPanel(props: BloggersPanelProps): ReactElement {
  const { feed, collectionMeta, failureReason, failureNeedsRestart, onRetry, resolveText: t, time, selectedId, onSelect } = props
  const metaText = collectionMeta.state === 'hidden'
    ? null
    : collectionMeta.state === 'unreadable'
      ? t(bazaarKey('bloggers.collectionUnreadable'))
      : collectionMeta.state === 'none'
        ? t(bazaarKey('bloggers.collectionNone'))
        : collectionMeta.state === 'success'
          ? t(bazaarKey('bloggers.collectionSuccess'), { time: collectionMeta.time })
          : t(bazaarKey('bloggers.collectionFailed'), { time: collectionMeta.time })
  const reason = failureReason ?? resolveStateViewText(time.language, 'ui.state.error.reason.unreadable')
  const unreadableText = resolveStateViewText(time.language, 'ui.state.error')
  return (
    <div className="panel blogger-panel">
      <div className="panel-h">
        <h2>{t(bazaarKey('bloggers.title'))} <span>{t(bazaarKey('bloggers.subtitle'))}</span></h2>
        {metaText === null ? null : <div className="meta">{metaText}</div>}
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
        {/* state-ternary: reviewed — 确实没有可显示博主帖时的空态组件，卡片内容不在此分支 */}
        {feed.state === 'empty' ? (
          <div className="blogger-state">
            <BazaarEmptyState
              reasonKey={bazaarKey('bloggers.emptyNoPosts')}
              resolveText={t}
              code="nothing-in-window"
            />
          </div>
        ) : null}
        {feed.items.length > 0 ? feed.items.map((post) => (
          <BloggerCard
            key={post.id}
            post={post}
            selected={selectedId === post.id}
            onSelect={onSelect}
            resolveText={t}
            time={time}
            unreadableText={unreadableText}
          />
        )) : null}
      </div>
    </div>
  )
}
