import { Button } from 'antd'
import { useState, type ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'

import type {
  RoosterHorizon,
  RoosterMeetingView,
  RoosterReviewSummaryView,
  RoosterRevisionView
} from '../../shared/rooster/roosterAnalysis'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
import { RoosterPortraitCard } from './RoosterPortraitCard'
import { RoosterPill } from './RoosterPill'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

const HORIZONS: readonly RoosterHorizon[] = ['24h', '7d', '30d']

function Watchpoints({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const colon = resolveText(`${BASE}.common.colon`)
  const rows = HORIZONS.map((horizon) => {
    const points = revision.calls.flatMap((call) =>
      call.watchpoints.filter((point) => point.horizon === horizon).map((point) => ({
        symbol: call.instrument.toUpperCase(),
        text: point.text,
        windowEnd: point.windowEnd
      }))
    )
    const text = points.length === 0
      ? resolveText(`${BASE}.watch.windowEmpty`)
      : points
        .map((point) => `${point.symbol}${colon}${point.text}`)
        .join(' ')
    const ends = points.map((point) => Date.parse(point.windowEnd)).filter((value) => Number.isFinite(value))
    const fallbackEnd = revision.calls[0]?.expiresAt[horizon]
    const until = ends.length > 0
      ? new Date(Math.max(...ends)).toISOString()
      : fallbackEnd ?? null
    return (
      <div className="w-item" key={horizon}>
        <div className="w-top">
          <b>{resolveText(`${BASE}.periods.${horizon}`)}</b>
          {until === null ? null : <span>{resolveText(`${BASE}.watch.until`, { time: time.compact(until) })}</span>}
        </div>
        <p>{text}</p>
      </div>
    )
  })
  return (
    <section className="panel rail-watch">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.watch.title`)}
          {helpTrigger({ text: resolveText(`${BASE}.watch.sub`) })}
        </h2>
      </div>
      <div className="panel-b">{rows}</div>
    </section>
  )
}

function Periods({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const dash = resolveText(`${BASE}.common.dash`)
  const rows = (['7d', '30d'] as const).map((horizon) => {
    const directions = revision.calls.map((call) => {
      const direction = horizon === '7d' ? call.direction7d : call.direction30d
      return resolveText(`${BASE}.dir.${direction}`)
    })
    const expires = revision.calls[0]?.expiresAt[horizon] ?? revision.publishedAt
    return (
      <div className="per-item" key={horizon}>
        <div className="per-top">
          <b>{resolveText(`${BASE}.periods.${horizon}`)}</b>
          <span>{directions.length === 2 ? resolveText(`${BASE}.periods.directionJoin`, { first: directions[0] ?? dash, second: directions[1] ?? dash }) : directions[0] ?? dash}</span>
        </div>
        <div className="per-sub">
          <span>{resolveText(`${BASE}.periods.size`)} {dash}</span>
          <span>{resolveText(`${BASE}.periods.range`, { start: time.compact(revision.publishedAt), end: time.compact(expires) })}</span>
        </div>
      </div>
    )
  })
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.periods.title`)}
          {helpTrigger({ lines: [resolveText(`${BASE}.periods.sub`), resolveText(`${BASE}.periods.rule`)] })}
        </h2>
      </div>
      <div className="panel-b">
        <div className="per-list">
          <div className="per-cap">{resolveText(`${BASE}.periods.cap`)}</div>
          {rows}
        </div>
      </div>
    </section>
  )
}

function Hit({ summary, resolveText }: Readonly<{ summary: RoosterReviewSummaryView; resolveText: ResolveText }>): ReactElement {
  const [groupsOpen, setGroupsOpen] = useState(false)
  const illustrative = summary.state === 'illustrative'
  const group = (key: string): ReactElement => (
    <div className="hit-row" key={key}>
      <b>{resolveText(`${BASE}.hit.${key}`)}</b>
      <span>{resolveText(`${BASE}.hit.n`, { n: resolveText(`${BASE}.hit.${key === 'up' ? 'dUp' : key === 'down' ? 'dDown' : key === 'flat' ? 'dFlat' : key === 'h' ? 'cH' : key === 'm' ? 'cM' : 'cL'}`) })}</span>
    </div>
  )
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.hit.title`)}
          {helpTrigger({ lines: [resolveText(`${BASE}.hit.note`), resolveText(`${BASE}.hit.rule`), resolveText(`${BASE}.hit.groupRule`)] })}
        </h2>
        {illustrative ? <span className="h-right"><RoosterPill tone="warn" labelKey={`${BASE}.hit.badge`} resolveText={resolveText} /></span> : null}
      </div>
      <div className="panel-b">
        {summary.state === 'unavailable' ? (
          <div className="miss">{resolveText(`${BASE}.hit.unavailable`)}</div>
        ) : (
          <>
            <div className="hit-row">
              <b>{resolveText(`${BASE}.hit.r30`)}</b>
              <span>{illustrative ? resolveText(`${BASE}.hit.v30`) : resolveText(`${BASE}.hit.checked`, { n: summary.last30.checked })}</span>
            </div>
            <div className="hit-row">
              <b>{resolveText(`${BASE}.hit.rall`)}</b>
              <span>{illustrative ? resolveText(`${BASE}.hit.vall`) : resolveText(`${BASE}.hit.checked`, { n: summary.allTime.checked })}</span>
            </div>
            {illustrative ? (
              <>
                <Button
                  type="text"
                  size="small"
                  className="text-action hit-toggle"
                  aria-expanded={groupsOpen}
                  onClick={() => { setGroupsOpen((open) => !open) }}
                >
                  {resolveText(`${BASE}.hit.${groupsOpen ? 'hide' : 'show'}`)}
                </Button>
                {groupsOpen ? (
                  <div className="groups">
                    <div className="grp">
                      <b className="t">{resolveText(`${BASE}.hit.byDir`)}</b>
                      {group('up')}
                      {group('down')}
                      {group('flat')}
                    </div>
                    <div className="grp">
                      <b className="t">{resolveText(`${BASE}.hit.byConf`)}</b>
                      {group('h')}
                      {group('m')}
                      {group('l')}
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}

function Meeting({ meeting, resolveText }: Readonly<{ meeting: RoosterMeetingView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const emptyText = resolveText(`${BASE}.meeting.empty`)
  const dash = resolveText(`${BASE}.common.dash`)
  return (
    <section className="panel">
      <div className="panel-h">
        <h2>
          {resolveText(`${BASE}.meeting.title`)}
          {helpTrigger({ text: resolveText(`${BASE}.meeting.tip`) })}
        </h2>
      </div>
      <div className="panel-b">
        {meeting.state === 'unavailable' ? (
          <div className="miss">{resolveText(`${BASE}.meeting.unavailable`, { reason: meeting.reasonText ?? resolveText(`${BASE}.common.notAvailable`) })}</div>
        ) : (
          <div className="wlog">
            <div className="wl-head" aria-hidden="true">{resolveText(`${BASE}.meeting.head`)}</div>
            {meeting.state === 'available' ? (
              meeting.steps.map((step, index) => {
                const at = step.at === null
                  ? dash
                  : step.status === 'runStart' || step.status === 'published'
                    ? time.seconds(step.at)
                    : time.time(step.at)
                const statusText = resolveText(`${BASE}.meeting.status.${step.status}`)
                return (
                  <div className="wl-row" key={index} data-status={step.status} title={`${at} ${statusText} ${step.label} · ${step.detail}`}>
                    <span className="wl-t">{at}</span>{' '}
                    <span className={`wl-ok wl-ok--${step.status}`}>{statusText}</span>{' '}
                    <span className="wl-e">{step.label}</span>
                    <span className="wl-d"> · {step.detail}</span>
                  </div>
                )
              })
            ) : (
              <div className="wl-row wl-row--empty" title={emptyText}>{emptyText}</div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

export function RoosterRail({ revision, resolveText }: Readonly<{
  revision: RoosterRevisionView | null
  resolveText: ResolveText
}>): ReactElement {
  if (revision === null) {
    return (
      <aside className="rail">
        <RoosterPortraitCard calls={[]} resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.failed`)} />
        <section className="panel rail-watch">
          <div className="panel-h">
            <h2>
              {resolveText(`${BASE}.watch.title`)}
              {helpTrigger({ text: resolveText(`${BASE}.watch.sub`) })}
            </h2>
          </div>
          <div className="panel-b"><div className="miss">{resolveText(`${BASE}.watch.noVersion`)}</div></div>
        </section>
        <section className="panel">
          <div className="panel-h">
            <h2>
              {resolveText(`${BASE}.periods.title`)}
              {helpTrigger({ lines: [resolveText(`${BASE}.periods.sub`), resolveText(`${BASE}.periods.rule`)] })}
            </h2>
          </div>
          <div className="panel-b"><div className="miss">{resolveText(`${BASE}.periods.noVersion`)}</div></div>
        </section>
        <Hit summary={{ state: 'illustrative' }} resolveText={resolveText} />
        <Meeting meeting={{ state: 'empty' }} resolveText={resolveText} />
      </aside>
    )
  }
  return (
    <aside className="rail">
      <RoosterPortraitCard calls={revision.calls} resolveText={resolveText} />
      <Watchpoints revision={revision} resolveText={resolveText} />
      <Periods revision={revision} resolveText={resolveText} />
      <Hit summary={revision.reviewSummary} resolveText={resolveText} />
      <Meeting meeting={revision.meeting} resolveText={resolveText} />
    </aside>
  )
}
