import type { ReactElement } from 'react'

import { StatusPill } from '@platform/ui/components/status-pill'

import type { RoosterIntradayReviewView, RoosterIntradayView } from '../../shared/rooster/roosterAnalysis'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
import { standingTone } from '../../shared/rooster/roosterTone'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

function reviewFailureKey(code: string | undefined): string {
  switch (code) {
    case 'review-output-missing': return 'reviewOutputMissing'
    case 'review-enqueue-lost': return 'reviewEnqueueLost'
    case 'analysis-provider-error':
    case 'analysis-provider-not-ready':
    case 'analysis-timeout': return 'modelNoResponse'
    case 'analysis-empty-answer':
    case 'analysis-invalid-json':
    case 'analysis-invalid-output-schema':
    case 'analysis-missing-evidence': return 'incompleteContent'
    case 'analysis-not-enabled': return 'notEnabled'
    case 'analysis-cancelled':
    case 'analysis-run-interrupted': return 'interrupted'
    default: return 'unknown'
  }
}

function ReviewBlock({ review, resolveText }: Readonly<{ review: RoosterIntradayReviewView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  if (review.status === 'failed') {
    return (
      <div>
        <div className="line">
          {resolveText(`${BASE}.intraday.failedLine`, {
            time: time.compact(review.triggeredAt),
            reason: resolveText(`${BASE}.intraday.failure.${reviewFailureKey(review.failureCode)}`)
          })}
        </div>
        <div className="small">{resolveText(`${BASE}.intraday.unchanged`)}</div>
      </div>
    )
  }
  return (
    <div>
      <div className="line">
        <b>{resolveText(`${BASE}.intraday.triggered`, { time: time.compact(review.triggeredAt) })}</b>
        {review.anomalies.map((anomaly, index) => <span key={index}> · {anomaly}</span>)}
      </div>
      <div className="inv"><span className="lbl">{resolveText(`${BASE}.intraday.happened`)}</span>{review.happened}</div>
      <div className="inv"><span className="lbl">{resolveText(`${BASE}.intraday.implication`)}</span>{review.implication}</div>
      <div className="inv">
        <span className="lbl">{resolveText(`${BASE}.intraday.standing`)}</span>
        {review.standing.map((entry) => (
          <span key={entry.instrument}>
            <b>{entry.instrument.toUpperCase()}</b>{' '}
            <StatusPill tone={standingTone(entry.verdict)} labelKey={`${BASE}.intraday.${entry.verdict}`} resolveText={resolveText} />
          </span>
        ))}
      </div>
      <div className="inv"><span className="lbl">{resolveText(`${BASE}.intraday.watchNext`)}</span>{review.watchNext}</div>
      <div className="small">{resolveText(`${BASE}.intraday.unchanged`)}</div>
      <div className="src">{resolveText(`${BASE}.intraday.dataCutoff`, { time: time.time(review.dataCutoff) })}</div>
    </div>
  )
}

export function RoosterIntradaySection({ intraday, resolveText }: Readonly<{
  intraday: RoosterIntradayView
  resolveText: ResolveText
}>): ReactElement {
  const time = useRoosterTime()
  const reviews = intraday.state === 'available'
    ? [...intraday.reviews].sort((left, right) => Date.parse(right.triggeredAt) - Date.parse(left.triggeredAt))
    : []
  const emptyText = intraday.state === 'available'
    ? (() => {
      if (!intraday.checked || intraday.lastCheckedAt === null) return resolveText(`${BASE}.intraday.notChecked`)
      const at = time.time(intraday.lastCheckedAt)
      if (intraday.uncheckedCategories.length === 0) return resolveText(`${BASE}.intraday.none`, { time: at })
      return resolveText(`${BASE}.intraday.noneWithUnchecked`, {
        time: at,
        categories: intraday.uncheckedCategories.join(resolveText(`${BASE}.common.listSeparator`))
      })
    })()
    : ''
  return (
    <section className="panel">
      <div className="panel-h"><h2>{resolveText(`${BASE}.intraday.title`)}</h2></div>
      <div className="panel-b">
        {reviews.length === 0 ? null : <div className="small">{resolveText(`${BASE}.intraday.blockSentence`)}</div>}
        {intraday.state === 'unavailable' ? (
          <div className="miss">
            <div>{resolveText(`${BASE}.intraday.unavailable`)}</div>
            <div>{resolveText(`${BASE}.intraday.unavailableBody`)}</div>
          </div>
        ) : reviews.length === 0 ? (
          <div className="miss">{emptyText}</div>
        ) : (
          reviews.map((review) => <ReviewBlock key={review.reviewId} review={review} resolveText={resolveText} />)
        )}
      </div>
    </section>
  )
}
