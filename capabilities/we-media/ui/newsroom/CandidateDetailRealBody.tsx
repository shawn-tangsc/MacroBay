import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { CandidateScoreBasis, gateReasonOf } from './CandidateScoreBasis'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'

import type { CandidateDetail, CandidateValidityState } from '../../contracts/candidate'
import {
  lifeClassOf,
  lifeText,
  poolNumberText,
  poolReadNoText,
  poolStateText,
  sourceTextOf,
  type NewsroomLife
} from './newsroomCandidateModel'
import {
  newsroomKey,
  type CandidateDetailState,
  type NewsroomPoolKind,
  type NewsroomResolveText
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'
import { httpUrlOf, linkSegmentsOf } from './candidateLinkText'

export type CandidateDetailRealBodyProps = Readonly<{
  state: CandidateDetailState
  pool: NewsroomPoolKind
  index: number
  total: number
  resolveText: NewsroomResolveText
  time: NewsroomTime
  onRetry: () => void
}>

function isoOf(ms: number): string { return new Date(ms).toISOString() }

function lifeOf(state: CandidateValidityState): NewsroomLife {
  if (state === 'ok') return 'ok'
  if (state === 'soon') return 'soon'
  if (state === 'gone') return 'gone'
  return 'no'
}

function validityTextOf(candidate: CandidateDetail, t: NewsroomResolveText, time: NewsroomTime): string {
  if (candidate.validityKind === 'duration' && candidate.validityHours !== undefined) {
    return t(newsroomKey('pool.validityHours'), { n: candidate.validityHours })
  }
  if (candidate.validityKind === 'until_next_release') {
    return candidate.validUntil === undefined
      ? t(newsroomKey('pool.validity.nextData'))
      : t(newsroomKey('pool.validityUntil'), { time: time.instant(isoOf(candidate.validUntil)) })
  }
  return t(newsroomKey('pool.validity.none'))
}

function Flow(props: Readonly<{ rejected: boolean; resolveText: NewsroomResolveText }>): ReactElement {
  const { rejected, resolveText: t } = props
  const steps = [
    { key: 'flowDelivered', className: '' },
    { key: 'flowFirstRead', className: 'on' },
    rejected
      ? { key: 'flowReject', className: 'no' }
      : { key: 'flowStore', className: 'on' },
    { key: 'flowExpire', className: '' }
  ]
  return (
    <div className="ci-flow">
      {steps.map((step, stepIndex) => (
        <span key={step.key} className="flow-step">
          {stepIndex === 0 ? null : <i>→</i>}
          <span className={step.className}>{t(newsroomKey(`pool.detail.${step.key}`))}</span>
        </span>
      ))}
    </div>
  )
}

/**
 * 真实候选详情（S2）：底部 `.cand-detail` 两列，无 8 棒流程；加载/读不到/真实。
 * 图片只用只读引用/占位，不接外网 <img>；链接只展示记录里的地址，不抓外链。
 */
export function CandidateDetailRealBody(props: CandidateDetailRealBodyProps): ReactElement {
  const { state, pool, index, total, resolveText: t, time, onRetry } = props
  if (state.state === 'loading' || state.state === 'empty') {
    return (
      <div className="detail-body detail-state">
        <LoadingState label={t(newsroomKey('loading'))} size="sm" />
      </div>
    )
  }
  if (state.state === 'error') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="error"
          reasonCode="unreadable"
          size="sm"
          action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
          productReason={{ key: 'pages.weMedia.newsroom.pool.detailError', resolve: t }}
        />
      </div>
    )
  }
  const candidate = state.candidate
  const isMaterial = pool === 'material'
  const rejected = candidate.status === 'rejected' || candidate.canWrite === 'unwritable'
  const using = candidate.status === 'picked'
  const stateLabel = using ? t(newsroomKey('pool.stateUsing')) : rejected ? poolReadNoText(t) : poolStateText(pool, t)
  const life = lifeOf(candidate.validityState)
  const sourceValue = sourceTextOf(candidate, t)
  const reason = gateReasonOf(candidate)
  const hasFreshScore = candidate.score !== undefined
  const judgedAt = candidate.judgedAt === undefined
    ? t(newsroomKey('dash'))
    : time.instant(isoOf(candidate.judgedAt))
  const title = candidate.text.trim() !== '' ? candidate.text : (candidate.title ?? candidate.url ?? '')
  const userRequest = candidate.userRequest !== undefined && candidate.userRequest.trim() !== '' ? candidate.userRequest : undefined
  const linkShown = candidate.url ?? candidate.title ?? t(newsroomKey('pool.linkMissing'))
  const linkHref = httpUrlOf(linkShown)
  return (
    <div className={`detail-body cand-detail${isMaterial ? '' : ' is-view'}`}>
      {state.refreshStale === true ? <RefreshStaleLine resolveText={t} onRetry={onRetry} /> : null}
      <div className="kicker">{t(newsroomKey(isMaterial ? 'pool.detail.kickerMaterial' : 'pool.detail.kickerView'))}</div>
      <div className="cd-cols">
        <div className="cd-main">
          <div className="cd-top">
            <span className="cand-no">{poolNumberText(pool, index, t)}</span>
            <span className={`cd-st${using ? ' using' : ''}`}>{stateLabel}</span>
            <span className="cd-pos">{t(newsroomKey('pool.detail.position'), { n: index + 1, total })}</span>
          </div>
          <div className="section">
            <h4>{t(newsroomKey(isMaterial ? 'pool.detail.textTitleMaterial' : 'pool.detail.textTitleView'))}</h4>
            <p className="cd-text">
              {linkSegmentsOf(title).map((segment, index) => segment.kind === 'link'
                ? <a key={`${String(index)}-link`} href={segment.href} target="_blank" rel="noreferrer">{segment.text}</a>
                : <span key={`${String(index)}-text`}>{segment.text}</span>)}
            </p>
          </div>
          {candidate.contentKind === 'image' ? (
            <div className="section">
              <h4>{t(newsroomKey('pool.detail.mediaImageTitle'))}</h4>
              <div className="cd-img-ph">
                <span className="ph-ico">▧</span>
                <b>{t(newsroomKey('pool.detail.mediaImageLabel'))}</b>
                <span>
                  {candidate.imageState === 'failed'
                    ? t(newsroomKey('pool.imageUnavailable'))
                    : candidate.imageRef === undefined
                      ? t(newsroomKey('pool.detail.mediaImageEmpty'))
                      : candidate.imageRef}
                </span>
              </div>
            </div>
          ) : null}
          {candidate.contentKind === 'link' ? (
            <div className="section">
              <h4>{t(newsroomKey('pool.detail.mediaLinkTitle'))}</h4>
              <div className="cd-link-ph">
                <span className="ph-ico">↗</span>
                <div>
                  <b>{t(newsroomKey('pool.detail.mediaLinkLabel'))}</b>
                  {linkHref === undefined
                    ? <span>{linkShown}</span>
                    : <a href={linkHref} target="_blank" rel="noreferrer">{linkShown}</a>}
                </div>
              </div>
            </div>
          ) : null}
          {userRequest !== undefined ? (
            <div className="section cd-ureq">
              <h4>{t(newsroomKey('pool.ureq.label'))}</h4>
              <div className="ureq-ph">
                <span className="ph-ico">❝</span>
                <div>
                  <b>{t(newsroomKey('pool.ureq.blockTitle'))}</b>
                  <span>{userRequest}</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <div className="cd-side">
          <div className="cd-grid">
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.provider.label'))}</span>
              <span className="v">{candidate.providerLabel !== '' ? candidate.providerLabel : t(newsroomKey('pool.providerMissing'))}</span>
            </div>
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.detail.typeLabel'))}</span>
              <span className="v">{t(newsroomKey(`pool.content.${candidate.contentKind}`))}</span>
            </div>
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.sourceLabel'))}</span>
              <span className={`v${candidate.sourceState === 'absent' ? ' none' : ''}`}>{sourceValue}</span>
            </div>
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.detail.statusLabel'))}</span>
              <span className="v">{t(newsroomKey(rejected ? 'pool.detail.statusRejected' : 'pool.detail.statusStored'))}</span>
            </div>
          </div>
          <CandidateScoreBasis candidate={candidate} resolveText={t} time={time} showUnrated />
          <div className="cd-intake">
            <h4>{t(newsroomKey('pool.detail.intakeTitle'))}</h4>
            <Flow rejected={rejected} resolveText={t} />
            <div className="cd-grid">
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.canWrite'))}</span>
                <span className={`v w-tag${rejected ? ' no' : ''}`}>
                  {t(newsroomKey(rejected ? 'pool.write.no' : 'pool.write.yes'))}
                </span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.validityLabel'))}</span>
                <span className="v">{validityTextOf(candidate, t, time)}</span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.lifeLabel'))}</span>
                <span className="v"><span className={`life ${lifeClassOf(life)}`}>{lifeText(life, t)}</span></span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.firstReaderLabel'))}</span>
                <span className="v">{t(newsroomKey('pool.intake.firstReaderValue'))}</span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.judgedAt'))}</span>
                <span className="v">{judgedAt}</span>
              </div>
              {hasFreshScore ? null : (
                <div className="cd-kv">
                  <span className="k">{t(newsroomKey('pool.intake.reason'))}</span>
                  <span className={`v${reason === undefined ? ' none' : ''}`}>{reason ?? t(newsroomKey('pool.unrecordedReason'))}</span>
                </div>
              )}
            </div>
          </div>
          <div className="section">
            <h4>{t(newsroomKey('pool.detail.accumulationTitle'))}</h4>
            <p className="cd-muted">{t(newsroomKey('pool.detail.accumulationBody'))}</p>
            <p className="cd-muted">{t(newsroomKey('pool.detail.accumulationBack'))}</p>
          </div>
        </div>
      </div>
    </div>
  )
}
