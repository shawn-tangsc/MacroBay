import { Button } from 'antd'
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { Segmented } from '@platform/ui/components/segmented'
import { StateView, STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'

import type {
  RoosterDirection,
  RoosterRecordRowView,
  RoosterRecordsQuery,
  RoosterRecordsView,
  RoosterVerdictStatus
} from '../../shared/rooster/roosterAnalysis'
import type { RoosterClient } from '../../shared/rooster/roosterClient'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
import { directionTone, verdictStatusTone } from '../../shared/rooster/roosterTone'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

type Filters = Readonly<{
  instrument: 'all' | 'btc' | 'eth'
  direction: 'all' | RoosterDirection
  status: 'all' | RoosterVerdictStatus
}>

const INITIAL_FILTERS: Filters = { instrument: 'all', direction: 'all', status: 'all' }

function queryOf(filters: Filters, cursor: string | undefined): RoosterRecordsQuery {
  return {
    ...(filters.instrument === 'all' ? {} : { instrument: filters.instrument }),
    ...(filters.direction === 'all' ? {} : { direction: filters.direction }),
    ...(filters.status === 'all' ? {} : { status: filters.status }),
    ...(cursor === undefined ? {} : { cursor }),
    limit: 30
  }
}

export function RoosterHistoryView({ client, resolveText, onOpenRecord }: Readonly<{
  client: RoosterClient
  resolveText: ResolveText
  onOpenRecord: (target: Readonly<{ recordId: string; version: number }>) => void
}>): ReactElement {
  const time = useRoosterTime()
  const [filters, setFilters] = useState<Filters>(INITIAL_FILTERS)
  const [view, setView] = useState<RoosterRecordsView | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const requestRef = useRef(0)

  const load = useCallback(async (next: Filters, cursor?: string): Promise<void> => {
    const requestId = requestRef.current + 1
    requestRef.current = requestId
    if (cursor === undefined) setView(null)
    else setLoadingMore(true)
    const raw = await client.records(queryOf(next, cursor))
    const result = next.status !== 'all' && raw.state === 'available'
      ? { ...raw, rows: raw.rows.filter((row) => row.direction24h !== 'no-call') }
      : raw
    if (requestRef.current !== requestId) return
    setLoadingMore(false)
    setView((previous) => {
      if (cursor === undefined || previous === null || previous.state !== 'available' || result.state !== 'available') {
        return result
      }
      return { state: 'available', rows: [...previous.rows, ...result.rows], nextCursor: result.nextCursor }
    })
  }, [client])

  useEffect(() => {
    void load(filters)
    return () => { requestRef.current += 1 }
  }, [filters, load])

  const active = filters.instrument !== 'all' || filters.direction !== 'all' || filters.status !== 'all'
  const clear = useCallback(() => { setFilters(INITIAL_FILTERS) }, [])
  const rows = view !== null && view.state === 'available' ? view.rows : []

  return (
    <div className="rooster-history">
      <h2 className="rooster-history__title">{resolveText(`${BASE}.history.title`)}</h2>
      <section className="rooster-panel rooster-history__summary">
        <div className="rooster-panel__head">
          <div>
            <h2>{resolveText(`${BASE}.history.summaryTitle`)}</h2>
            <span className="rooster-panel__meta">{resolveText(`${BASE}.history.summaryDescription`)}</span>
          </div>
          <StatusPill tone="warn" labelKey={`${BASE}.history.summaryBadge`} resolveText={resolveText} />
        </div>
        <div className="rooster-panel__note">{resolveText(`${BASE}.history.summaryRule`)}</div>
      </section>
      <div className="rooster-history__filters">
        <span className="rooster-history__filter">
          <span className="rooster-panel__meta">{resolveText(`${BASE}.history.filterInstrument`)}</span>
          <Segmented
            ariaLabelKey={`${BASE}.history.filterInstrument`}
            value={filters.instrument}
            items={[
              { value: 'all', labelKey: `${BASE}.history.all` },
              { value: 'btc', labelKey: `${BASE}.asset.btc` },
              { value: 'eth', labelKey: `${BASE}.asset.eth` }
            ]}
            onChange={(next) => { setFilters((previous) => ({ ...previous, instrument: next === 'btc' || next === 'eth' ? next : 'all' })) }}
            resolveText={resolveText}
          />
        </span>
        <span className="rooster-history__filter">
          <span className="rooster-panel__meta">{resolveText(`${BASE}.history.filterDirection`)}</span>
          <Segmented
            ariaLabelKey={`${BASE}.history.filterDirection`}
            value={filters.direction}
            items={[
              { value: 'all', labelKey: `${BASE}.history.all` },
              { value: 'bullish', labelKey: `${BASE}.dir.bullish` },
              { value: 'bearish', labelKey: `${BASE}.dir.bearish` },
              { value: 'range', labelKey: `${BASE}.dir.range` },
              { value: 'no-call', labelKey: `${BASE}.dir.no-call` }
            ]}
            onChange={(next) => { setFilters((previous) => ({ ...previous, direction: next as Filters['direction'] })) }}
            resolveText={resolveText}
          />
        </span>
        <span className="rooster-history__filter">
          <span className="rooster-panel__meta">{resolveText(`${BASE}.history.filterStatus`)}</span>
          <Segmented
            ariaLabelKey={`${BASE}.history.filterStatus`}
            value={filters.status}
            items={[
              { value: 'all', labelKey: `${BASE}.history.all` },
              { value: 'pending-review', labelKey: `${BASE}.status.pending-review` },
              { value: 'invalidated', labelKey: `${BASE}.status.invalidated` },
              { value: 'expired', labelKey: `${BASE}.status.expired` }
            ]}
            onChange={(next) => { setFilters((previous) => ({ ...previous, status: next as Filters['status'] })) }}
            resolveText={resolveText}
          />
        </span>
        {active ? (
          <Button type="text" size="small" className="text-action" onClick={clear}>
            {resolveText(`${BASE}.history.clear`)}
          </Button>
        ) : null}
      </div>
      {view === null ? (
        <section className="rooster-panel">
          <LoadingState label={resolveText(`${BASE}.history.loading`)} />
        </section>
      ) : view.state === 'unavailable' ? (
        <section className="rooster-panel">
          <StateView
            state="error"
            reasonCode="unreadable"
            productTitle={{ key: 'pages.roosterAnalysis.history.errorTitle', resolve: resolveText }}
            productReason={{ key: 'pages.roosterAnalysis.history.errorBody', resolve: resolveText }}
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void load(filters) } }}
          />
        </section>
      ) : view.state === 'empty' ? (
        <section className="rooster-panel">
          <StateView
            state="empty"
            reasonCode="not-yet"
            productTitle={{ key: 'pages.roosterAnalysis.history.emptyTitle', resolve: resolveText }}
            productReason={{ key: 'pages.roosterAnalysis.history.emptyBody', resolve: resolveText }}
          />
        </section>
      ) : rows.length === 0 ? (
        <section className="rooster-panel">
          <StateView
            state="empty"
            reasonCode="filtered-out"
            productTitle={{ key: 'pages.roosterAnalysis.history.noMatchTitle', resolve: resolveText }}
            productReason={{ key: 'pages.roosterAnalysis.history.noMatchBody', resolve: resolveText }}
            productActionLabel={{ key: 'pages.roosterAnalysis.history.clear', resolve: resolveText }}
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.clear_filter, onSelect: clear }}
          />
        </section>
      ) : (
        <>
          <div className="rooster-history__table" aria-label={resolveText(`${BASE}.history.title`)}>
            <div className="rooster-history__head">
              <span>{resolveText(`${BASE}.history.colWhen`)}</span>
              <span>{resolveText(`${BASE}.history.colInstrument`)}</span>
              <span>{resolveText(`${BASE}.history.colDirection`)}</span>
              <span>{resolveText(`${BASE}.history.colSize`)}</span>
              <span>{resolveText(`${BASE}.history.colStatus`)}</span>
            </div>
            {rows.map((row) => (
              <HistoryRow key={`${row.recordId}:${row.version}:${row.instrument}`} row={row} resolveText={resolveText} time={time} onOpen={onOpenRecord} />
            ))}
          </div>
          {view.state === 'available' && view.nextCursor !== null ? (
            <div className="rooster-history__more">
              <Button loading={loadingMore} onClick={() => { void load(filters, view.nextCursor ?? undefined) }}>
                {resolveText(`${BASE}.history.more`)}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

function HistoryRow({ row, resolveText, time, onOpen }: Readonly<{
  row: RoosterRecordRowView
  resolveText: ResolveText
  time: ReturnType<typeof useRoosterTime>
  onOpen: (target: Readonly<{ recordId: string; version: number }>) => void
}>): ReactElement {
  const versionText = row.manualRefresh
    ? resolveText(`${BASE}.history.versionManual`, { version: row.version, time: time.time(row.publishedAt) })
    : resolveText(`${BASE}.history.version`, { version: row.version })
  const status = row.direction24h === 'no-call'
    ? <span className="rooster-panel__meta">{resolveText(`${BASE}.history.notCounted`)}</span>
    : <StatusPill tone={verdictStatusTone(row.status as RoosterVerdictStatus)} labelKey={`${BASE}.status.${row.status}`} resolveText={resolveText} />
  return (
    <button
      type="button"
      className="rooster-history__row"
      aria-label={[
        resolveText(`${BASE}.history.rowDate`, { date: time.date(row.scheduledFor), time: time.time(row.scheduledFor) }),
        row.instrument.toUpperCase(),
        resolveText(`${BASE}.dir.${row.direction24h}`),
        row.allocation24h === null ? resolveText(`${BASE}.alloc.dash`) : resolveText(`${BASE}.alloc.${row.allocation24h}`),
        row.direction24h === 'no-call' ? resolveText(`${BASE}.history.notCounted`) : resolveText(`${BASE}.status.${row.status}`),
        versionText
      ].join(' · ')}
      onClick={() => { onOpen({ recordId: row.recordId, version: row.version }) }}
    >
      <span className="rooster-history__cell">
        <span className="rooster-history__date">
          {resolveText(`${BASE}.history.rowDate`, { date: time.date(row.scheduledFor), time: time.time(row.scheduledFor) })}
        </span>
        <span className="rooster-panel__meta">{versionText}</span>
      </span>
      <span className="rooster-history__cell"><b>{row.instrument.toUpperCase()}</b></span>
      <span className="rooster-history__cell">
        <StatusPill tone={directionTone(row.direction24h)} labelKey={`${BASE}.dir.${row.direction24h}`} resolveText={resolveText} />
      </span>
      <span className="rooster-history__cell">
        {row.allocation24h === null ? resolveText(`${BASE}.alloc.dash`) : resolveText(`${BASE}.alloc.${row.allocation24h}`)}
      </span>
      <span className="rooster-history__cell">{status}</span>
    </button>
  )
}
