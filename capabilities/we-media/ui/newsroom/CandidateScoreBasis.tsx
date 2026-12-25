import type { ReactElement } from 'react'

import type { CandidateDetail } from '../../contracts/candidate'
import { CANDIDATE_SCORE_DIM_MAX } from '../../store/candidateScore'
import { newsroomKey, type NewsroomResolveText } from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type CandidateScoreBasisProps = Readonly<{
  candidate: CandidateDetail
  resolveText: NewsroomResolveText
  time: NewsroomTime
  /** 候选详情：无新鲜分时显示一行「未评分」；帖子详情不显示该块。 */
  showUnrated?: boolean
}>

const DIMS = ['audience', 'hook', 'wallet', 'timing', 'source', 'writable'] as const

/** 初评理由：decisions 里最近一条 kind='gate' 的非空 reason；没有就 undefined（不编）。 */
export function gateReasonOf(candidate: CandidateDetail): string | undefined {
  for (let index = candidate.decisions.length - 1; index >= 0; index -= 1) {
    const decision = candidate.decisions[index]
    if (decision?.kind === 'gate' && typeof decision.reason === 'string' && decision.reason.trim() !== '') {
      return decision.reason
    }
  }
  return undefined
}

function scoredAtTextOf(ms: number, time: NewsroomTime): string | undefined {
  if (!Number.isFinite(ms) || ms <= 0) return undefined
  return time.instant(new Date(ms).toISOString())
}

/** 评分依据块（候选详情与在编/已发帖详情共用；只读、无按钮、不染色）。 */
export function CandidateScoreBasis(props: CandidateScoreBasisProps): ReactElement | null {
  const { candidate, resolveText: t, time, showUnrated = false } = props
  const score = candidate.score
  if (score === undefined) {
    if (!showUnrated) return null
    return (
      <div className="section cd-score-basis">
        <h4>{t(newsroomKey('pool.score.basisTitle'))}</h4>
        <p className="cd-muted">{t(newsroomKey('pool.score.unrated'))}</p>
      </div>
    )
  }
  const originKey = score.origin === 'gate' || score.origin === 'backfill' || score.origin === 'recheck'
    ? `pool.score.origin.${score.origin}`
    : undefined
  const scoredAt = scoredAtTextOf(score.scoredAt, time)
  const reason = gateReasonOf(candidate)
  const timingState = score.timingState
  const timingReasonKey = timingState === 'window-expired'
    ? 'pool.score.timingReason.windowExpired'
    : timingState === 'off-board'
      ? 'pool.score.timingReason.offBoard'
      : undefined
  return (
    <div className="section cd-score-basis">
      <h4>{t(newsroomKey('pool.score.basisTitle'))}</h4>
      <div className="cd-grid">
        <div className="cd-kv">
          <span className="k">{t(newsroomKey('pool.score.totalLabel'))}</span>
          <span className="v">{t(newsroomKey('pool.score.tag'), { n: score.total })}</span>
        </div>
        {DIMS.map((dim) => (
          <div className="cd-kv" key={dim}>
            <span className="k">{t(newsroomKey(`pool.score.dim.${dim}`))}</span>
            <span className="v">{`${score[dim]} / ${CANDIDATE_SCORE_DIM_MAX[dim]}`}</span>
          </div>
        ))}
        {originKey === undefined ? null : (
          <div className="cd-kv">
            <span className="k">{t(newsroomKey('pool.score.originLabel'))}</span>
            <span className="v">{t(newsroomKey(originKey))}</span>
          </div>
        )}
        {scoredAt === undefined ? null : (
          <div className="cd-kv">
            <span className="k">{t(newsroomKey('pool.score.scoredAtLabel'))}</span>
            <span className="v">{scoredAt}</span>
          </div>
        )}
      </div>
      {timingReasonKey === undefined ? null : (
        <div className="cd-score-timing">
          <p className="cd-muted">{t(newsroomKey('pool.score.timingFolded'))}</p>
          <p className="cd-muted">{t(newsroomKey(timingReasonKey))}</p>
        </div>
      )}
      {reason === undefined ? null : (
        <div className="cd-kv cd-score-reason">
          <span className="k">{t(newsroomKey('pool.score.reasonLabel'))}</span>
          <span className="v">{reason}</span>
        </div>
      )}
    </div>
  )
}
