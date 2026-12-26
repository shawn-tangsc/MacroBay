import { useEffect, useState, type ReactElement } from 'react'

import { registerHallDetailContent, resolveHallDetailDefault, type HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'
import { openHallTaskDetail } from '@platform/agent-hall/desktop/taskDetailOpener'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView, STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterCallView, RoosterRevisionView } from './roosterAnalysis'
import { useRoosterTime } from './roosterFormat'
import { confidenceReasonKeys, directionTone, verdictStatusTone } from './roosterTone'
import { roosterClient, type RoosterClient } from './roosterClient'
import '../../pages/rooster-analysis/roosterAnalysis.css'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export type RoosterMarketOpenDetailShape = Readonly<{
  recordId: string
  version: number
  state?: 'published' | 'running' | 'retrying' | 'failed' | 'unavailable'
  failureCode?: string
  retryAttempts?: number
  retryAttempt?: number
}>

export function roosterDetailOf(detail: HallDetailView): RoosterMarketOpenDetailShape | undefined {
  const direct = (detail as { marketOpenDetail?: unknown }).marketOpenDetail
  const nested = detail.rowDetail?.marketOpenDetail
  const candidate = direct ?? nested
  if (candidate === null || typeof candidate !== 'object') return undefined
  const value = candidate as { recordId?: unknown; version?: unknown }
  if (typeof value.recordId !== 'string' || typeof value.version !== 'number') return undefined
  return candidate as RoosterMarketOpenDetailShape
}

function reasonOf(code: string | undefined, resolveText: ResolveText): string {
  switch (code) {
    case 'model-no-response': return resolveText(`${BASE}.state.reasons.modelNoResponse`)
    case 'market-data-unavailable': return resolveText(`${BASE}.state.reasons.marketDataUnavailable`)
    case 'incomplete-content': return resolveText(`${BASE}.state.reasons.incompleteContent`)
    case 'internal-error': return resolveText(`${BASE}.state.reasons.internalError`)
    default: return resolveText(`${BASE}.state.reasons.unknown`)
  }
}

function DrawerCall({ call, resolveText }: Readonly<{ call: RoosterCallView; resolveText: ResolveText }>): ReactElement {
  const locale = useShellLanguage()
  const time = useRoosterTime()
  const noCall = call.direction24h === 'no-call'
  const why = confidenceReasonKeys(call)
    .map((reason) => resolveText(`${BASE}.confidence.reasons.${reason.key}`, reason.params))
    .filter((text) => text !== '')
    .join(resolveText(`${BASE}.common.separator`))
  const last = call.changeSinceLast.kind === 'hold' && call.changeSinceLast.allocationChanged
    ? `${resolveText(`${BASE}.more.compare.holdAlloc`)}${call.changeSinceLast.text === '' ? '' : ` · ${call.changeSinceLast.text}`}`
    : call.changeSinceLast.kind === 'flip' || call.changeSinceLast.kind === 'hold'
      ? call.changeSinceLast.text
      : resolveText(`${BASE}.more.compare.${call.changeSinceLast.kind}`)
  const priceText = (value: number): string => {
    try {
      return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)
    } catch {
      return String(value)
    }
  }
  const observedText = call.statusDetail === null
    ? ''
    : call.statusDetail.observedText ?? resolveText(`${BASE}.call.noData`)
  return (
    <section className={`rooster-drawer-call rooster-call--${call.direction24h}`}>
      <div className="rooster-call__head">
        <span className="rooster-call__symbol">{call.symbol}</span>
        <StatusPill tone={directionTone(call.direction24h)} labelKey={`${BASE}.dir.${call.direction24h}`} resolveText={resolveText} />
        {call.status === 'pending-review' ? null : (
          <StatusPill tone={verdictStatusTone(call.status)} labelKey={`${BASE}.status.${call.status}`} resolveText={resolveText} />
        )}
        {call.allocation24h === null || noCall ? null : (
          <span className="rooster-call__size">{resolveText(`${BASE}.alloc.label`, { value: resolveText(`${BASE}.alloc.${call.allocation24h}`) })}</span>
        )}
      </div>
      {noCall ? (
        <div className="rooster-call__line">
          <b>{resolveText(`${BASE}.call.noCallTitle`)}</b>
          {call.noCallReason24hCode !== null
            ? <span> · {resolveText(`${BASE}.call.noCallCodes.${call.noCallReason24hCode === 'price-unavailable' ? 'priceUnavailable' : call.noCallReason24hCode === 'price-history-unavailable' ? 'priceHistoryUnavailable' : 'sigmaUnavailable'}`)}</span>
            : call.noCallReason24h === null ? null : <span> · {call.noCallReason24h}</span>}
        </div>
      ) : null}
      <div className="rooster-call__levels">
        {call.keyLevels.above === null ? null : (
          <span><em>{resolveText(`${BASE}.call.upper`)}</em><b>{priceText(call.keyLevels.above.price)}</b></span>
        )}
        {call.keyLevels.below === null ? null : (
          <span><em>{resolveText(`${BASE}.call.lower`)}</em><b>{priceText(call.keyLevels.below.price)}</b></span>
        )}
      </div>
      {call.invalidation.length === 0 ? null : (
        <div className="rooster-call__line">
          <em>{resolveText(`${BASE}.call.invalidation`)}</em>
          <ul>
            {call.invalidation.map((entry, index) => <li key={index}>{entry.sentence}</li>)}
          </ul>
        </div>
      )}
      {call.statusDetail === null ? null : (
        <div className="rooster-call__line rooster-call__note--bad">
          {resolveText(`${BASE}.call.invalidatedText`, {
            time: time.compact(call.statusDetail.triggeredAt),
            sentence: call.statusDetail.sentence,
            observed: observedText
          })}
        </div>
      )}
      {call.status === 'expired' ? <div className="rooster-call__line">{resolveText(`${BASE}.call.expiredText`)}</div> : null}
      {call.confidence === null || noCall ? null : (
        <div className="rooster-call__line">
          {resolveText(`${BASE}.confidence.label`, { level: resolveText(`${BASE}.confidence.${call.confidence}`), why })}
        </div>
      )}
      {noCall ? null : (
        <div className="rooster-call__line"><em>{resolveText(`${BASE}.call.last`)}</em>{resolveText(`${BASE}.common.colon`)}{last}</div>
      )}
      {call.watchpoints.filter((point) => point.horizon === '24h').map((point, index) => (
        <div className="rooster-call__line" key={index}><em>{resolveText(`${BASE}.drawer.watch`)}</em>{resolveText(`${BASE}.common.colon`)}{point.text}</div>
      ))}
      <div className="rooster-call__line rooster-drawer-call__horizons">
        <span><em>{resolveText(`${BASE}.periods.24h`)}</em> {resolveText(`${BASE}.dir.${call.direction24h}`)}</span>
        <span><em>{resolveText(`${BASE}.periods.7d`)}</em> {resolveText(`${BASE}.dir.${call.direction7d}`)}</span>
        <span><em>{resolveText(`${BASE}.periods.30d`)}</em> {resolveText(`${BASE}.dir.${call.direction30d}`)}</span>
      </div>
    </section>
  )
}

function DrawerBody({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const lateMinutes = Math.max(0, Math.floor((Date.parse(revision.publishedAt) - Date.parse(revision.scheduledFor)) / 60000))
  const meta = revision.manualRefresh
    ? resolveText(`${BASE}.drawer.manualMeta`, {
      date: time.date(revision.scheduledFor),
      time: time.time(revision.publishedAt),
      version: revision.version,
      cutoff: time.time(revision.dataCutoff)
    })
    : resolveText(`${BASE}.drawer.meta`, {
      date: time.date(revision.scheduledFor),
      time: time.time(revision.publishedAt),
      version: revision.version,
      cutoff: time.time(revision.dataCutoff)
    })
  const intraday = revision.intraday.state === 'available' ? revision.intraday : null
  const latest = intraday === null || intraday.reviews.length === 0
    ? undefined
    : [...intraday.reviews].sort((left, right) => Date.parse(right.triggeredAt) - Date.parse(left.triggeredAt))[0]
  const standingText = latest === undefined || latest.status === 'failed' || latest.standing.length === 0
    ? null
    : latest.standing.some((entry) => entry.verdict === 'not-holds')
      ? resolveText(`${BASE}.drawer.intradayStandingNotHolds`)
      : latest.standing.some((entry) => entry.verdict === 'unclear')
        ? resolveText(`${BASE}.drawer.intradayStandingUnclear`)
        : resolveText(`${BASE}.drawer.intradayStandingHolds`)
  return (
    <div className="rooster-drawer">
      <div className="rooster-drawer__meta">
        <span>{meta}</span>
        {lateMinutes >= 1 ? <span>{resolveText(`${BASE}.drawer.late`, { minutes: lateMinutes })}</span> : null}
      </div>
      {revision.calls.map((call) => <DrawerCall key={call.instrument} call={call} resolveText={resolveText} />)}
      {intraday === null || intraday.reviews.length === 0 ? null : latest === undefined || latest.status === 'failed' || standingText === null ? (
        <div className="rooster-drawer__intraday">
          {resolveText(`${BASE}.drawer.intradayFailed`, {
            n: intraday.reviews.length,
            time: time.time(latest?.triggeredAt ?? intraday.lastCheckedAt ?? '')
          })}
        </div>
      ) : (
        <div className="rooster-drawer__intraday">
          {resolveText(`${BASE}.drawer.intraday`, {
            n: intraday.reviews.length,
            time: time.time(latest.triggeredAt),
            standing: standingText
          })}
        </div>
      )}
      {revision.missingData.length === 0 ? null : (
        <div className="rooster-drawer__missing">
          {resolveText(`${BASE}.drawer.missingData`, {
            text: revision.missingData.map((gap) => gap.label).join(resolveText(`${BASE}.common.separator`))
          })}
        </div>
      )}
      <div className="rooster-drawer__foot">{resolveText(`${BASE}.drawer.foot`)}</div>
    </div>
  )
}

export function RoosterTaskDetailContent({ detail, workKey, resolveText, client = roosterClient }: Readonly<{
  detail: RoosterMarketOpenDetailShape
  workKey?: string
  resolveText: ResolveText
  client?: RoosterClient
}>): ReactElement {
  const [revision, setRevision] = useState<RoosterRevisionView | null>(null)
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const state = detail.state ?? 'published'
  useEffect(() => {
    if (state !== 'published') return
    let alive = true
    setLoading(true)
    void client.revision({ recordId: detail.recordId, version: detail.version }).then((result) => {
      if (!alive) return
      setLoading(false)
      setRevision(result.recordId === '' ? null : result)
    })
    return () => { alive = false }
  }, [client, detail.recordId, detail.version, state, reload])
  if (state === 'running') {
    return (
      <div className="rooster-drawer">
        <LoadingState label={resolveText(`${BASE}.drawer.runningText`)} />
        <div className="rooster-panel__meta">{resolveText(`${BASE}.drawer.runningAfter`)}</div>
      </div>
    )
  }
  if (state === 'retrying') {
    return (
      <div className="rooster-drawer">
        <LoadingState label={resolveText(`${BASE}.drawer.retryingText`, {
          reason: reasonOf(detail.failureCode, resolveText),
          attempt: detail.retryAttempt ?? detail.retryAttempts ?? 1
        })} />
      </div>
    )
  }
  if (state === 'failed') {
    return (
      <div className="rooster-drawer">
        {/* 平台 StateView 守卫把 error.operation-failed 定为必须带动作（白名单仅 retry）；产品设计里失败态无动作，按守卫保留真实的重新读取。 */}
        <StateView
          state="error"
          reasonCode="operation-failed"
          productTitle={{ key: 'pages.roosterAnalysis.drawer.failedTitle', resolve: resolveText }}
          productReason={{
            key: 'pages.roosterAnalysis.drawer.failedBody',
            params: { reason: reasonOf(detail.failureCode, resolveText) },
            resolve: resolveText
          }}
          productActionLabel={{ key: 'pages.roosterAnalysis.state.retry', resolve: resolveText }}
          action={{
            labelKey: STATE_VIEW_ACTION_KEYS.retry,
            onSelect: () => { if (workKey !== undefined && workKey !== '') openHallTaskDetail(workKey) }
          }}
        />
      </div>
    )
  }
  if (state === 'unavailable') {
    return (
      <div className="rooster-drawer">
        <StateView
          state="error"
          reasonCode="unreadable"
          productTitle={{ key: 'pages.roosterAnalysis.drawer.unavailableTitle', resolve: resolveText }}
          productReason={{ key: 'pages.roosterAnalysis.drawer.unavailableBody', resolve: resolveText }}
          productActionLabel={{ key: 'pages.roosterAnalysis.state.retry', resolve: resolveText }}
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { setReload((count) => count + 1) } }}
        />
      </div>
    )
  }
  if (loading) {
    return <div className="rooster-drawer"><LoadingState label={resolveText(`${BASE}.common.loading`)} /></div>
  }
  if (revision === null) {
    return (
      <div className="rooster-drawer">
        <StateView
          state="error"
          reasonCode="unreadable"
          productTitle={{ key: 'pages.roosterAnalysis.drawer.unavailableTitle', resolve: resolveText }}
          productReason={{ key: 'pages.roosterAnalysis.drawer.unavailableBody', resolve: resolveText }}
          productActionLabel={{ key: 'pages.roosterAnalysis.state.retry', resolve: resolveText }}
          action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { setReload((count) => count + 1) } }}
        />
      </div>
    )
  }
  return <DrawerBody revision={revision} resolveText={resolveText} />
}

export function registerRoosterHallDetail(): void {
  registerHallDetailContent('zodiac-rooster', (detail, resolveText) => {
    const view = roosterDetailOf(detail)
    if (view === undefined) {
      const fallback = resolveHallDetailDefault('zodiac-rooster')?.(detail, resolveText) ?? null
      return (
        <div className="rooster-old-record">
          <div className="rooster-old-record__head">
            <StatusPill tone="muted" labelKey={`${BASE}.drawer.oldBadge`} resolveText={resolveText} />
            <span className="rooster-panel__note">{resolveText(`${BASE}.drawer.oldText`)}</span>
          </div>
          {fallback}
        </div>
      )
    }
    return <RoosterTaskDetailContent detail={view} workKey={detail.workKey} resolveText={resolveText} />
  })
}
