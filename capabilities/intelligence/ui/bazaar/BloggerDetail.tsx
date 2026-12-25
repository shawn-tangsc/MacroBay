import { useState, type ReactElement } from 'react'

import { Play } from 'lucide-react'

import { buildRemoteMediaImageUrl, parseRemoteMediaImageUrl } from '@platform/ui/images/remoteMediaUrl'

import {
  BAZAAR_BLOGGER_TEXT_LIMIT,
  isHttpBloggerUrl,
  type BazaarBloggerPost
} from './bloggersModel'
import type { BloggerMediaView } from '../../contracts/bloggerPosts'
import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarTime } from './bazaarTime'
import { BloggerMetricsRow } from './BloggerMetricsRow'

type BloggerDetailProps = Readonly<{
  post: BazaarBloggerPost
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/** 详情区可取的图片地址：contract 的 https 预览图走平台 app-image 取图通道；已是平台引用原样用。 */
function mediaImageSrc(previewUrl: string): string | null {
  const built = buildRemoteMediaImageUrl(previewUrl)
  if (built !== null) return built
  if (!previewUrl.startsWith('app-image://remote-media/')) return null
  return parseRemoteMediaImageUrl(previewUrl) === null ? null : previewUrl
}

function validMediaOf(post: BazaarBloggerPost): readonly (BloggerMediaView & { src: string })[] {
  const media = post.media ?? []
  const valid: (BloggerMediaView & { src: string })[] = []
  for (const item of media) {
    if (valid.length >= 4) break
    const src = mediaImageSrc(item.previewUrl)
    if (src === null) continue
    valid.push({ ...item, src })
  }
  return valid
}

function mediaAltOf(item: BloggerMediaView, t: BazaarResolveText): string {
  const custom = item.altText?.trim() ?? ''
  if (custom !== '') return custom
  const key = item.kind === 'photo'
    ? 'bloggers.mediaAltPhoto'
    : item.kind === 'video'
      ? 'bloggers.mediaAltVideo'
      : 'bloggers.mediaAltGif'
  return t(bazaarKey(key))
}

function MediaTile(props: Readonly<{
  item: BloggerMediaView & { src: string }
  failed: boolean
  onFail: () => void
  resolveText: BazaarResolveText
}>): ReactElement {
  const { item, failed, onFail, resolveText: t } = props
  const fallbackKey = item.kind === 'photo' ? 'bloggers.mediaImageUnavailable' : 'bloggers.mediaCoverUnavailable'
  return (
    <span className={failed ? 'blogger-media-tile is-failed' : 'blogger-media-tile'} data-media-kind={item.kind}>
      {failed ? (
        <span className="blogger-media-fallback">{t(bazaarKey(fallbackKey))}</span>
      ) : (
        <>
          <img
            src={item.src}
            alt={mediaAltOf(item, t)}
            loading="lazy"
            decoding="async"
            onError={onFail}
          />
          {item.kind === 'video' ? (
            <span className="blogger-media-play" aria-hidden="true"><Play size={14} aria-hidden="true" /></span>
          ) : null}
          {item.kind === 'gif' ? (
            <span className="blogger-media-badge" aria-hidden="true">{t(bazaarKey('bloggers.mediaGifBadge'))}</span>
          ) : null}
        </>
      )}
    </span>
  )
}

function BloggerMedia(props: Readonly<{
  post: BazaarBloggerPost
  media: readonly (BloggerMediaView & { src: string })[]
  resolveText: BazaarResolveText
}>): ReactElement {
  const { post, media, resolveText: t } = props
  const [failed, setFailed] = useState<ReadonlySet<number>>(() => new Set())
  const markFailed = (index: number): void => {
    setFailed((previous) => {
      if (previous.has(index)) return previous
      const next = new Set(previous)
      next.add(index)
      return next
    })
  }
  const grid = (
    <span className="blogger-media-grid" data-count={String(media.length)}>
      {media.map((item, index) => (
        <MediaTile
          key={`${item.src}:${index}`}
          item={item}
          failed={failed.has(index)}
          onFail={() => { markFailed(index) }}
          resolveText={t}
        />
      ))}
    </span>
  )
  if (!isHttpBloggerUrl(post.url)) {
    return <div className="blogger-media">{grid}</div>
  }
  return (
    <a className="blogger-media" href={post.url} target="_blank" rel="noreferrer">
      {grid}
      <span className="blogger-sr">{t(bazaarKey('bloggers.mediaOpen'))}</span>
    </a>
  )
}

/**
 * 详情区：博主帖全文（不截断；超 8000 字沿用 truncated 提示 + 原帖）。
 * 顺序：kicker → @handle + 时间 → 正文全文 → 媒体 → 原帖；不出现新闻字段/分析卡/解读。
 */
export function BloggerDetail(props: BloggerDetailProps): ReactElement {
  const { post, resolveText: t, time } = props
  const handle = post.handle.startsWith('@') ? post.handle : `@${post.handle}`
  const textAvailable = post.textState === 'available'
  const media = validMediaOf(post)
  return (
    <div className="blogger-detail">
      <div className="kicker">{t(bazaarKey('bloggers.detailKicker'))}</div>
      <div className="blogger-detail-head">
        <h3>{handle}</h3>
        <span className="blogger-detail-time">{time.dateTime(post.postedAt)}</span>
      </div>
      <div className="blogger-detail-text">
        {textAvailable ? post.text : t(bazaarKey('bloggers.detailTextUnavailable'))}
      </div>
      {textAvailable && post.truncated === true ? (
        <div className="blogger-detail-truncated">
          {t(bazaarKey('bloggers.truncated'), { n: BAZAAR_BLOGGER_TEXT_LIMIT })}
        </div>
      ) : null}
      {media.length > 0 ? <BloggerMedia post={post} media={media} resolveText={t} /> : null}
      <BloggerMetricsRow metrics={post.metrics} time={time} resolveText={t} showCapturedAt />
      {isHttpBloggerUrl(post.url) ? (
        <div className="blogger-detail-foot">
          <a className="blogger-link" href={post.url} target="_blank" rel="noreferrer">
            {t(bazaarKey('bloggers.original'))}
          </a>
        </div>
      ) : null}
    </div>
  )
}
