import type { ReactElement } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import {
  bazaarHotTopicKey,
  bazaarHotKindText,
  bazaarKey,
  formatBazaarNumber,
  type BazaarHotTopic,
  type BazaarResolveText,
  type BazaarSelection
} from './bazaarModel'
import { bazaarLatestPatrolEntry, type BazaarLiveDetail, type BazaarLivePatrol } from './bazaarLiveData'
import { BazaarErrorState, BazaarLoading } from './BazaarStatus'
import { NewsDetail } from './NewsDetail'
import { BloggerDetail } from './BloggerDetail'
import type { BazaarBloggerPost } from './bloggersModel'
import { stripHotInterpretationIdentityLine } from './hotInterpretationText'
import type { BazaarTime } from './bazaarTime'

export type DetailPanelProps = Readonly<{
  selection: BazaarSelection
  hotTopics: readonly BazaarHotTopic[]
  hotCapturedAt: string | null
  patrol: BazaarLivePatrol
  newsDetail: BazaarLiveDetail
  hasSelectable: boolean
  listsLoading: boolean
  nothingReadable: boolean
  onRetryPatrol: () => void
  onRetryNewsDetail: () => void
  patrolFailureReason: string | null
  detailFailureReason: string | null
  /** 选中的博主帖（已在列表中加载的那条；选中快照由外层保留）。 */
  bloggerPost?: BazaarBloggerPost
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/** 右栏：热点详情 / 新闻详情 / 初始空态 / 加载/失败/缺失态。 */
export function DetailPanel(props: DetailPanelProps): ReactElement {
  const {
    selection, hotTopics, hotCapturedAt, patrol, newsDetail, hasSelectable, listsLoading, nothingReadable,
    onRetryPatrol, onRetryNewsDetail, patrolFailureReason, detailFailureReason, bloggerPost, resolveText: t, time
  } = props
  if (selection.kind === 'hot') {
    const hot = hotTopics.find((item) => bazaarHotTopicKey(item) === selection.hotKey)
    if (hot === undefined) {
      return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('detail.empty'))}</div></section>
    }
    const kind = bazaarHotKindText(hot.eventKind, t)
    const patrolLatest = bazaarLatestPatrolEntry(patrol.rounds)
    // 解读首行的「话题 · 原帖 URL」身份行只在库里，详情只显示三段正文（下面「来源」已有可点话题页）。
    const interpretation = stripHotInterpretationIdentityLine(hot.interpretation || patrolLatest?.interpretation || '')
    const dash = t(bazaarKey('common.dash'))
    const reason = patrolFailureReason ?? resolveStateViewText(time.language, 'ui.state.error.reason.unreadable')
    return (
      <section className="panel detail">
        <div className="detail-body">
          <div className="kicker">{t(bazaarKey('hot.kicker'), { rank: hot.rank })}</div>
          <h3>{hot.tag}</h3>
          <div className="detail-chips">
            <span className="chip">{t(bazaarKey('hot.importance'), { n: hot.importance ?? dash })}</span>
            {hot.discussing === null ? null : (
              <span className="chip">
                {t(bazaarKey('hot.discussing'), { n: formatBazaarNumber(hot.discussing, time.locale) })}
              </span>
            )}
            {kind === '' ? null : <span className="chip">{kind}</span>}
            {hotCapturedAt === null ? null : (
              <span className="chip">{t(bazaarKey('slip.captured'), { time: time.fullMinute(hotCapturedAt) })}</span>
            )}
          </div>
          <div className="section">
            <h4>{t(bazaarKey('hot.interpretation'))}</h4>
            {hot.interpretation || patrol.state === 'available' ? (
              <pre>{interpretation === '' ? t(bazaarKey('hot.noInterpretation')) : interpretation}</pre>
            ) : patrol.state === 'loading' ? (
              <BazaarLoading minHeight={80} />
            ) : (
              <BazaarErrorState
                reasonKey={bazaarKey('state.patrolUnavailable')}
                reasonParams={{ reason }}
                resolveText={t}
                onRetry={onRetryPatrol}
                reasonCode="unreadable"
              />
            )}
          </div>
          {hot.url ? (
            <div className="section">
              <h4>{t(bazaarKey('hot.link'))}</h4>
              <p><a href={hot.url} target="_blank" rel="noreferrer">{t(bazaarKey('hot.openTopic'))}</a></p>
            </div>
          ) : null}
        </div>
      </section>
    )
  }
  if (selection.kind === 'news') {
    if (newsDetail.state === 'loading') {
      return <section className="panel detail"><BazaarLoading fill /></section>
    }
    if (newsDetail.state === 'unavailable') {
      const reason = detailFailureReason ?? resolveStateViewText(time.language, 'ui.state.error.reason.unreadable')
      return (
        <section className="panel detail">
          <div className="detail-state">
            <BazaarErrorState
              reasonKey={bazaarKey('state.detailUnavailable')}
              reasonParams={{ reason }}
              resolveText={t}
              onRetry={onRetryNewsDetail}
            />
          </div>
        </section>
      )
    }
    if (newsDetail.state === 'missing') {
      return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('state.detailMissing'))}</div></section>
    }
    if (newsDetail.item === undefined) {
      return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('detail.empty'))}</div></section>
    }
    return (
      <section className="panel detail">
        <div className="detail-body">
          <NewsDetail item={newsDetail.item} resolveText={t} time={time} onRetryAnalysis={onRetryNewsDetail} />
        </div>
      </section>
    )
  }
  if (selection.kind === 'blogger') {
    if (bloggerPost === undefined) {
      return <section className="panel detail"><div className="detail-empty">{t(bazaarKey('detail.empty'))}</div></section>
    }
    // key 按帖 + 媒体签名：换帖或同帖媒体刷新都重挂详情，上一帖的图片失败下标不带过来。
    const bloggerKey = `${bloggerPost.id}:${(bloggerPost.media ?? []).map((item) => item.previewUrl).join('|')}`
    return (
      <section className="panel detail">
        <div className="detail-body">
          <BloggerDetail key={bloggerKey} post={bloggerPost} resolveText={t} time={time} />
        </div>
      </section>
    )
  }
  return (
    <section className="panel detail">
      {listsLoading
        ? <BazaarLoading fill />
        : (
          <div className="detail-empty">
            {hasSelectable
              ? t(bazaarKey('detail.empty'))
              : t(bazaarKey(nothingReadable ? 'state.nothingReadable' : 'state.noSelectable'))}
          </div>
        )}
    </section>
  )
}
