import type { ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'

import {
  newsroomKey,
  type NewsroomPoolKind,
  type NewsroomResolveText,
  type NewsroomSelection
} from './newsroomModel'
import {
  canWriteText,
  isRejectedIntake,
  isUserProvider,
  lifeClassOf,
  lifeText,
  poolMetaCounts,
  poolNumberText,
  poolReadNoText,
  poolStateText,
  providerKindText,
  providerWhoText,
  validityText
} from './newsroomCandidateModel'
import { NEWSROOM_DEMO_CANDIDATES } from './newsroomDemoCandidates'

export type CandidatePoolsProps = Readonly<{
  selection: NewsroomSelection
  onSelect: (pool: NewsroomPoolKind, index: number) => void
  resolveText: NewsroomResolveText
}>

/**
 * 候选素材 / 候选观点两池（S1 示例版）：真实候选读口接上后换真实数据；
 * 当前无真实读口，显示 22:48 v4 示例并在池上明确标注「演示数据」，不写库、不参与真实计数。
 */
export function CandidatePools(props: CandidatePoolsProps): ReactElement {
  const { selection, onSelect, resolveText: t } = props
  const snapshot = NEWSROOM_DEMO_CANDIDATES
  const isActive = (pool: NewsroomPoolKind, index: number): boolean =>
    selection.kind === 'candidate' && selection.pool === pool && selection.index === index
  const metaOf = (pool: NewsroomPoolKind): string => {
    const counts = poolMetaCounts(snapshot, pool)
    return t(newsroomKey('pool.demoMeta'), { stored: counts.stored, total: counts.total })
  }
  return (
    <div className="cand-row" id="candRow">
      <div className="panel cand-panel mat-panel">
        <div className="panel-h">
          <h2>{t(newsroomKey('pool.materialTitle'))} <span>{t(newsroomKey('pool.materialSub'))}</span></h2>
          <div className="meta">{metaOf('material')}</div>
        </div>
        <div className="cand-note">
          <span>{t(newsroomKey('pool.demoBadge'))}</span>
          {helpTrigger({ text: t(newsroomKey('pool.demoNote')) })}
        </div>
        <div className="cand-list" id="matPool">
          {snapshot.pools.material.map((item, index) => {
            const rejected = isRejectedIntake(item.intake)
            const active = isActive('material', index)
            const state = rejected ? poolReadNoText(t) : poolStateText('material', t)
            return (
              <button
                key={`material-${index}`}
                type="button"
                className={`cand${rejected ? ' rejected' : ''}${active ? ' active' : ''}`}
                aria-pressed={active}
                data-pool="mat"
                data-i={index}
                onClick={() => { onSelect('material', index) }}
              >
                <div className="cand-top">
                  <span className="cand-no">{poolNumberText('material', index, t)}</span>
                  <span className="cand-st">{state}</span>
                </div>
                <div className="cand-text">{item.text}</div>
                <div className="cand-by">
                  <span className="k">{t(newsroomKey('pool.provider.label'))}</span>
                  <span className="who">{providerWhoText(item.by, t)}</span>
                  <span className={`kind-tag t-${item.by}`}>{providerKindText(item.by, t)}</span>
                </div>
                <div className="cand-intake">
                  <span className="k">{t(newsroomKey('pool.intake.label'))}</span>
                  <span className={`w${rejected ? ' no' : ''}`}>
                    {canWriteText(item.intake.canWrite, t)}
                  </span>
                  <span className="ttl">
                    {t(newsroomKey('pool.intake.validityValue'), {
                      ttl: validityText(item.intake.validity, t)
                    })}
                  </span>
                  <span className={`life ${lifeClassOf(item.intake.life)}`}>
                    {lifeText(item.intake.life, t)}
                  </span>
                </div>
                {isUserProvider(item.by) ? (
                  <div className="cand-ureq">
                    <span className="k">{t(newsroomKey('pool.ureq.label'))}</span>
                    <span className="v">{t(newsroomKey('pool.ureq.cardValue'))}</span>
                  </div>
                ) : null}
                <div className="cand-src">
                  <span className="k">{t(newsroomKey('pool.sourceLabel'))}</span>
                  <span className={`v${item.src === null ? ' none' : ''}`}>
                    {item.src ?? t(newsroomKey('pool.sourceNone'))}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="panel cand-panel view-panel">
        <div className="panel-h">
          <h2>{t(newsroomKey('pool.viewTitle'))} <span>{t(newsroomKey('pool.viewSub'))}</span></h2>
          <div className="meta">{metaOf('view')}</div>
        </div>
        <div className="cand-note">
          <span>{t(newsroomKey('pool.demoBadge'))}</span>
          {helpTrigger({ text: t(newsroomKey('pool.demoNote')) })}
        </div>
        <div className="cand-list" id="viewPool">
          {snapshot.pools.view.map((item, index) => {
            const rejected = isRejectedIntake(item.intake)
            const active = isActive('view', index)
            const state = rejected ? poolReadNoText(t) : poolStateText('view', t)
            return (
              <button
                key={`view-${index}`}
                type="button"
                className={`cand${rejected ? ' rejected' : ''}${active ? ' active' : ''}`}
                aria-pressed={active}
                data-pool="view"
                data-i={index}
                onClick={() => { onSelect('view', index) }}
              >
                <div className="cand-top">
                  <span className="cand-no">{poolNumberText('view', index, t)}</span>
                  <span className="cand-st pick">{state}</span>
                </div>
                <div className="cand-text">{item.text}</div>
                <div className="cand-by">
                  <span className="k">{t(newsroomKey('pool.provider.label'))}</span>
                  <span className="who">{providerWhoText(item.by, t)}</span>
                  <span className={`kind-tag t-${item.by}`}>{providerKindText(item.by, t)}</span>
                </div>
                <div className="cand-intake">
                  <span className="k">{t(newsroomKey('pool.intake.label'))}</span>
                  <span className={`w${rejected ? ' no' : ''}`}>
                    {canWriteText(item.intake.canWrite, t)}
                  </span>
                  <span className="ttl">
                    {t(newsroomKey('pool.intake.validityValue'), {
                      ttl: validityText(item.intake.validity, t)
                    })}
                  </span>
                  <span className={`life ${lifeClassOf(item.intake.life)}`}>
                    {lifeText(item.intake.life, t)}
                  </span>
                </div>
                {isUserProvider(item.by) ? (
                  <div className="cand-ureq">
                    <span className="k">{t(newsroomKey('pool.ureq.label'))}</span>
                    <span className="v">{t(newsroomKey('pool.ureq.cardValue'))}</span>
                  </div>
                ) : null}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
