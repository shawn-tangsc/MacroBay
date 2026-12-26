import type { ReactElement } from 'react'

import { MARKET_OPEN_AGENT_AVATAR_URL } from '@capabilities/market-open/ui'
import { StatusPill } from '@platform/ui/components/status-pill'

import type {
  RoosterHorizon,
  RoosterMeetingView,
  RoosterReviewSummaryView,
  RoosterRevisionView
} from '../../shared/rooster/roosterAnalysis'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
import { directionTone } from '../../shared/rooster/roosterTone'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

const HORIZONS: readonly RoosterHorizon[] = ['24h', '7d', '30d']

function Watchpoints({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const rows = HORIZONS.flatMap((horizon) =>
    revision.calls.flatMap((call) =>
      call.watchpoints.filter((point) => point.horizon === horizon).map((point, index) => (
        <div className="rooster-rail__item" key={`${horizon}-${call.instrument}-${index}`}>
          <div className="rooster-rail__item-head">
            <b>{resolveText(`${BASE}.watch.${horizon}`)}</b>
            <span>{resolveText(`${BASE}.watch.until`, { time: time.compact(point.windowEnd) })}</span>
          </div>
          <p>{point.text}</p>
        </div>
      ))
    )
  )
  return (
    <section className="rooster-panel rooster-rail__panel">
      <div className="rooster-panel__head">
        <div>
          <h2>{resolveText(`${BASE}.watch.title`)}</h2>
          <span className="rooster-panel__meta">{resolveText(`${BASE}.watch.sub`)}</span>
        </div>
      </div>
      {rows.length === 0 ? <div className="rooster-panel__missing">{resolveText(`${BASE}.watch.none`)}</div> : rows}
    </section>
  )
}

function Periods({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  return (
    <section className="rooster-panel rooster-rail__panel">
      <div className="rooster-panel__head">
        <div>
          <h2>{resolveText(`${BASE}.periods.title`)}</h2>
          <span className="rooster-panel__meta">{resolveText(`${BASE}.periods.sub`)}</span>
        </div>
      </div>
      {HORIZONS.filter((horizon) => horizon !== '24h').map((horizon) => (
        <div className="rooster-rail__period" key={horizon}>
          <b>{resolveText(`${BASE}.periods.${horizon}`)}</b>
          <div className="rooster-rail__directions">
            {revision.calls.map((call) => {
              const direction = horizon === '7d' ? call.direction7d : call.direction30d
              return (
                <StatusPill
                  key={call.instrument}
                  tone={directionTone(direction)}
                  labelKey={`${BASE}.dir.${direction}`}
                  resolveText={resolveText}
                />
              )
            })}
          </div>
          <span className="rooster-panel__meta">
            {resolveText(`${BASE}.periods.until`, {
              time: time.compact(revision.calls[0]?.expiresAt[horizon] ?? revision.publishedAt)
            })}
          </span>
        </div>
      ))}
      <div className="rooster-panel__note">{resolveText(`${BASE}.periods.rule`)}</div>
    </section>
  )
}

function Hit({ summary, resolveText }: Readonly<{ summary: RoosterReviewSummaryView; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-panel rooster-rail__panel">
      <div className="rooster-panel__head">
        <div>
          <h2>{resolveText(`${BASE}.hit.title`)}</h2>
        </div>
        {summary.state === 'illustrative' ? (
          <StatusPill tone="warn" labelKey={`${BASE}.hit.badge`} resolveText={resolveText} />
        ) : null}
      </div>
      {summary.state === 'illustrative' ? (
        <>
          <div className="rooster-panel__note">{resolveText(`${BASE}.hit.note`)}</div>
          <div className="rooster-panel__note">{resolveText(`${BASE}.hit.rule`)}</div>
        </>
      ) : summary.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.hit.unavailable`)}</div>
      ) : (
        <>
          <div className="rooster-rail__hit-row">
            <b>{resolveText(`${BASE}.hit.r30`)}</b>
            <span>{resolveText(`${BASE}.hit.checked`, { n: summary.last30.checked })}</span>
          </div>
          <div className="rooster-rail__hit-row">
            <b>{resolveText(`${BASE}.hit.rall`)}</b>
            <span>{resolveText(`${BASE}.hit.checked`, { n: summary.allTime.checked })}</span>
          </div>
          <div className="rooster-panel__note">{resolveText(`${BASE}.hit.rule`)}</div>
        </>
      )}
    </section>
  )
}

function Meeting({ meeting, resolveText }: Readonly<{ meeting: RoosterMeetingView; resolveText: ResolveText }>): ReactElement | null {
  const time = useRoosterTime()
  if (meeting.state === 'empty') return null
  return (
    <section className="rooster-panel rooster-rail__panel">
      <div className="rooster-panel__head">
        <div>
          <h2>{resolveText(`${BASE}.meeting.title`)}</h2>
          <span className="rooster-panel__meta">{resolveText(`${BASE}.meeting.sub`)}</span>
        </div>
      </div>
      {meeting.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.common.notAvailable`)}</div>
      ) : (
        <ol className="rooster-meeting">
          {meeting.steps.map((step, index) => (
            <li key={index} className="rooster-meeting__step">
              <span className="rooster-panel__meta">{time.time(step.at)}</span>
              <b>{step.label}</b>
              <span>{step.detail}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export function RoosterRail({ revision, resolveText }: Readonly<{
  revision: RoosterRevisionView
  resolveText: ResolveText
}>): ReactElement {
  return (
    <aside className="rooster-rail">
      <div className="rooster-rail__portrait">
        <img src={MARKET_OPEN_AGENT_AVATAR_URL} alt="" />
      </div>
      <Watchpoints revision={revision} resolveText={resolveText} />
      <Periods revision={revision} resolveText={resolveText} />
      <Hit summary={revision.reviewSummary} resolveText={resolveText} />
      <Meeting meeting={revision.meeting} resolveText={resolveText} />
    </aside>
  )
}
