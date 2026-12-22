import type { ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'

import {
  newsroomKey,
  type NewsroomPoolKind,
  type NewsroomResolveText
} from './newsroomModel'
import {
  canWriteText,
  isRejectedIntake,
  isUserProvider,
  lifeClassOf,
  lifeText,
  poolNumberText,
  poolReadNoText,
  poolStateText,
  providerKindText,
  providerWhoText,
  validityText
} from './newsroomCandidateModel'
import { NEWSROOM_DEMO_CANDIDATES } from './newsroomDemoCandidates'

export type CandidateDetailBodyProps = Readonly<{
  pool: NewsroomPoolKind
  index: number
  sampleReason?: 'not-wired' | 'empty'
  resolveText: NewsroomResolveText
}>

/**
 * 22:48 版候选详情（底部 `.detail-body.cand-detail` 两列，无抽屉）：
 * 左列全文 + 图片/链接占位 + 用户口头要求；右列 2×2 字段格 + 巳蛇初读块 + 积累说明。
 */
export function CandidateDetailBody(props: CandidateDetailBodyProps): ReactElement {
  const { pool, index, sampleReason = 'not-wired', resolveText: t } = props
  const snapshot = NEWSROOM_DEMO_CANDIDATES
  const isMaterial = pool === 'material'
  const items = isMaterial ? snapshot.pools.material : snapshot.pools.view
  const item = items[index]
  if (item === undefined) return <div className="detail-body detail-state" />
  const rejected = isRejectedIntake(item.intake)
  const state = rejected ? poolReadNoText(t) : poolStateText(pool, t)
  const source = isMaterial
    ? (snapshot.pools.material[index]?.src ?? null)
    : null
  const providerWho = providerWhoText(item.by, t)
  const providerKind = providerKindText(item.by, t)
  const write = canWriteText(item.intake.canWrite, t)
  const validity = validityText(item.intake.validity, t)
  const life = lifeText(item.intake.life, t)
  return (
    <div className={`detail-body cand-detail${isMaterial ? '' : ' is-view'}`}>
      <div className="kicker">
        {t(newsroomKey(isMaterial ? 'pool.detail.kickerMaterial' : 'pool.detail.kickerView'))}
      </div>
      <div className="cand-note cd-demo" data-reason={sampleReason}>
        <span>{t(newsroomKey('pool.demoBadge'))}</span>
        {helpTrigger({ text: sampleReason === 'empty' ? t(newsroomKey('pool.demoEmptyLabel')) : t(newsroomKey('pool.demoNote')) })}
      </div>
      <div className="cd-cols">
        <div className="cd-main">
          <div className="cd-top">
            <span className="cand-no">{poolNumberText(pool, index, t)}</span>
            <span className="cd-st">{state}</span>
            <span className="cd-pos">
              {t(newsroomKey('pool.detail.position'), { n: index + 1, total: items.length })}
            </span>
          </div>
          <div className="section">
            <h4>{t(newsroomKey(isMaterial ? 'pool.detail.textTitleMaterial' : 'pool.detail.textTitleView'))}</h4>
            <p className="cd-text">{item.text}</p>
          </div>
          {item.by === 'image' ? (
            <div className="section">
              <h4>{t(newsroomKey('pool.detail.mediaImageTitle'))}</h4>
              <div className="cd-img-ph">
                <span className="ph-ico">▧</span>
                <b>{t(newsroomKey('pool.detail.mediaImageLabel'))}</b>
                <span>{t(newsroomKey('pool.detail.mediaImageEmpty'))}</span>
              </div>
            </div>
          ) : null}
          {item.by === 'link' ? (
            <div className="section">
              <h4>{t(newsroomKey('pool.detail.mediaLinkTitle'))}</h4>
              <div className="cd-link-ph">
                <span className="ph-ico">↗</span>
                <div>
                  <b>{t(newsroomKey('pool.detail.mediaLinkLabel'))}</b>
                  <span>{t(newsroomKey('pool.detail.mediaLinkEmpty'))}</span>
                </div>
              </div>
            </div>
          ) : null}
          {isUserProvider(item.by) ? (
            <div className="section cd-ureq">
              <h4>{t(newsroomKey('pool.ureq.label'))}</h4>
              <div className="ureq-ph">
                <span className="ph-ico">❝</span>
                <div>
                  <b>{t(newsroomKey('pool.ureq.blockTitle'))}</b>
                  <span>{t(newsroomKey('pool.ureq.blockBody'))}</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
        <div className="cd-side">
          <div className="cd-grid">
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.provider.label'))}</span>
              <span className="v">{providerWho}</span>
            </div>
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.detail.typeLabel'))}</span>
              <span className="v"><span className={`kind-tag t-${item.by}`}>{providerKind}</span></span>
            </div>
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.sourceLabel'))}</span>
              <span className={`v${source === null ? ' none' : ''}`}>
                {source ?? t(newsroomKey('pool.sourceNone'))}
              </span>
            </div>
            <div className="cd-kv">
              <span className="k">{t(newsroomKey('pool.detail.statusLabel'))}</span>
              <span className="v">
                {t(newsroomKey(rejected ? 'pool.detail.statusRejected' : 'pool.detail.statusStored'))}
              </span>
            </div>
          </div>
          <div className="section cd-intake">
            <h4>{t(newsroomKey('pool.detail.intakeTitle'))}</h4>
            <div className="ci-flow">
              <span>{t(newsroomKey('pool.detail.flowDelivered'))}</span>
              <i>→</i>
              <span className="on">{t(newsroomKey('pool.detail.flowFirstRead'))}</span>
              <i>→</i>
              <span className={rejected ? 'no' : undefined}>
                {t(newsroomKey(rejected ? 'pool.detail.flowReject' : 'pool.detail.flowStore'))}
              </span>
              <i>→</i>
              <span>{t(newsroomKey('pool.detail.flowExpire'))}</span>
            </div>
            <div className="cd-grid">
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.canWrite'))}</span>
                <span className="v">
                  <span className={`w-tag${rejected ? ' no' : ''}`}>{write}</span>
                </span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.validityLabel'))}</span>
                <span className="v">{validity}</span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.lifeLabel'))}</span>
                <span className="v">
                  <span className={`life ${lifeClassOf(item.intake.life)}`}>{life}</span>
                </span>
              </div>
              <div className="cd-kv">
                <span className="k">{t(newsroomKey('pool.intake.firstReaderLabel'))}</span>
                <span className="v">{t(newsroomKey('pool.intake.firstReaderValue'))}</span>
              </div>
            </div>
            <p className="cd-muted">
              {t(newsroomKey(isMaterial ? 'pool.detail.intakeNoteMaterial' : 'pool.detail.intakeNoteView'))}
            </p>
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
