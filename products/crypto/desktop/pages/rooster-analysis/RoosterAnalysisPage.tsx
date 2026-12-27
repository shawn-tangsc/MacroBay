import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'

import { useConfirm } from '@platform/ui/components/confirm'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView, STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state'

import type {
  RoosterDirection,
  RoosterRevisionView,
  RoosterTodayView
} from '../../shared/rooster/roosterAnalysis'
import { roosterClient, type RoosterClient } from '../../shared/rooster/roosterClient'
import { RoosterAnalysisView } from './RoosterAnalysisView'
import { RoosterHistoryView } from './RoosterHistoryView'
import { RoosterMoreDrawer } from './RoosterMoreDrawer'
import { RoosterPortraitCard } from './RoosterPortraitCard'
import { RoosterRail } from './RoosterRail'
import { RoosterTopBar } from './RoosterTopBar'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'
import type { RoosterHeroBanner } from './RoosterCallsSection'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string
type Target = Readonly<{ recordId: string; version: number }>
type PreviousCall = Readonly<{ asset: string; direction: RoosterDirection }>
type PreviousSnapshot = Readonly<{ publishedAt: string; calls: readonly PreviousCall[] }>

function previousLineOf(previous: PreviousSnapshot, resolveText: ResolveText): string {
  const items = previous.calls.map((call) => resolveText(`${BASE}.state.previousCallItem`, {
    asset: call.asset,
    direction: resolveText(`${BASE}.dir.${call.direction}`)
  }))
  return items.slice(1).reduce(
    (text, item) => resolveText(`${BASE}.state.previousCallJoin`, { first: text, second: item }),
    items[0] ?? ''
  )
}

export type RoosterAnalysisPageProps = Readonly<{
  resolveText: ResolveText
  active: boolean
  client?: RoosterClient
}>

function refreshFailureKey(code: string): string {
  switch (code) {
    case 'analysis-not-enabled': return 'notEnabled'
    case 'analysis-provider-error':
    case 'analysis-provider-not-ready':
    case 'analysis-timeout': return 'modelNoResponse'
    case 'analysis-invalid-output-schema':
    case 'analysis-empty-answer':
    case 'analysis-invalid-json':
    case 'analysis-missing-evidence': return 'incompleteContent'
    case 'timeout': return 'timeout'
    default: return 'unknown'
  }
}

function reasonKey(failureCode: string): string {
  switch (failureCode) {
    case 'model-no-response': return `${BASE}.state.reasons.modelNoResponse`
    case 'market-data-unavailable': return `${BASE}.state.reasons.marketDataUnavailable`
    case 'incomplete-content': return `${BASE}.state.reasons.incompleteContent`
    case 'internal-error': return `${BASE}.state.reasons.internalError`
    case 'missed': return `${BASE}.state.missedReason`
    default: return `${BASE}.state.reasons.unknown`
  }
}

function PlainAnalysisLayout({ resolveText, kpiState, children }: Readonly<{
  resolveText: ResolveText
  kpiState: string
  children: ReactNode
}>): ReactElement {
  return (
    <div className="rooster-analysis">
      <div className="page">
        <div className="layout">
          <aside className="rail">
            <RoosterPortraitCard calls={[]} resolveText={resolveText} kpiState={kpiState} />
          </aside>
          <div className="stack top-stack">
            <section className="panel"><div className="panel-b">{children}</div></section>
          </div>
        </div>
      </div>
    </div>
  )
}

export function RoosterAnalysisPage({ resolveText, active, client = roosterClient }: RoosterAnalysisPageProps): ReactElement {
  const time = useRoosterTime()
  const confirm = useConfirm()
  const [view, setView] = useState<'analysis' | 'history'>('analysis')
  const [today, setToday] = useState<RoosterTodayView | null>(null)
  const [target, setTarget] = useState<Target | null>(null)
  const [revision, setRevision] = useState<RoosterRevisionView | null>(null)
  const [revisionLoading, setRevisionLoading] = useState(false)
  const [revisionError, setRevisionError] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [refreshRunning, setRefreshRunning] = useState(false)
  const [refreshNote, setRefreshNote] = useState<'idle' | 'failed'>('idle')
  const [refreshFailureCode, setRefreshFailureCode] = useState<string>('unknown')
  const [previous, setPrevious] = useState<PreviousSnapshot | null | undefined>(undefined)
  const refreshStartedAtRef = useRef<number | null>(null)
  const todayRequestRef = useRef(0)
  const revisionRequestRef = useRef(0)
  const previousVersionRef = useRef<number | null>(null)

  const reloadToday = useCallback(async (): Promise<RoosterTodayView | null> => {
    const requestId = todayRequestRef.current + 1
    todayRequestRef.current = requestId
    const result = await client.today()
    if (todayRequestRef.current !== requestId) return null
    setToday(result)
    if (result.state === 'published' && result.manualFailureCode !== undefined) {
      setRefreshNote('failed')
      setRefreshFailureCode(result.manualFailureCode)
    }
    return result
  }, [client])

  useEffect(() => {
    if (!active || view !== 'analysis') return
    void reloadToday()
  }, [active, view, reloadToday])

  useEffect(() => {
    if (!active || view !== 'analysis' || today === null || today.state !== 'failed') return
    let cancelled = false
    void client.records({ limit: 20 }).then((result) => {
      if (cancelled) return
      const rows = result.state === 'available' ? result.rows : []
      const first = rows[0]
      if (first === undefined) {
        setPrevious(null)
        return
      }
      const sameRecord = rows.filter((row) => row.recordId === first.recordId && row.version === first.version)
      const calls = (['btc', 'eth'] as const).flatMap((instrument) => {
        const row = sameRecord.find((entry) => entry.instrument === instrument)
        return row === undefined ? [] : [{ asset: instrument.toUpperCase(), direction: row.direction24h }]
      })
      setPrevious(calls.length === 0 ? null : { publishedAt: first.publishedAt, calls })
    }).catch(() => { if (!cancelled) setPrevious(null) })
    return () => { cancelled = true }
  }, [active, view, today, client])

  const derivedTarget = useMemo<Target | null>(() => {
    if (target !== null) return target
    if (today !== null && today.state === 'published') {
      return { recordId: today.recordId, version: today.latestVersion }
    }
    return null
  }, [target, today])

  useEffect(() => {
    if (!active || derivedTarget === null) {
      if (derivedTarget === null) setRevision(null)
      return
    }
    const requestId = revisionRequestRef.current + 1
    revisionRequestRef.current = requestId
    setRevisionLoading(true)
    setRevisionError(false)
    void client.revision(derivedTarget).then((result) => {
      if (revisionRequestRef.current !== requestId) return
      setRevisionLoading(false)
      if (result.recordId === '') {
        setRevision(null)
        setRevisionError(true)
        return
      }
      setRevision(result)
    })
  }, [active, derivedTarget, client])

  useEffect(() => {
    if (!refreshRunning || !active) return
    let cancelled = false
    refreshStartedAtRef.current = Date.now()
    const timer = window.setInterval(() => {
      void client.today().then((next) => {
        if (cancelled) return
        if (next.state === 'published' && (previousVersionRef.current === null || next.latestVersion > previousVersionRef.current)) {
          setRefreshRunning(false)
          setRefreshNote('idle')
          setToday(next)
          setTarget(null)
          return
        }
        if (next.state === 'published' && next.manualFailureCode !== undefined) {
          setRefreshRunning(false)
          setRefreshFailureCode(next.manualFailureCode)
          setRefreshNote('failed')
          return
        }
        if (next.state === 'failed' || next.state === 'unavailable') {
          setRefreshRunning(false)
          setRefreshFailureCode(next.state === 'failed' ? next.failureCode : 'unavailable')
          setRefreshNote('failed')
          return
        }
        if (refreshStartedAtRef.current !== null && Date.now() - refreshStartedAtRef.current >= 10 * 60 * 1000) {
          setRefreshRunning(false)
          setRefreshFailureCode('timeout')
          setRefreshNote('failed')
        }
      })
    }, 5000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [refreshRunning, active, client])

  const onOpenHistory = useCallback(() => { setView('history') }, [])
  const onOpenAnalysis = useCallback(() => { setView('analysis') }, [])
  const onOpenRecord = useCallback((next: Target) => {
    setTarget(next)
    setView('analysis')
  }, [])
  const onSelectVersion = useCallback((version: number) => {
    if (revision === null) return
    setTarget({ recordId: revision.recordId, version })
  }, [revision])
  const onRefresh = useCallback(() => {
    confirm({
      title: resolveText(`${BASE}.refresh.confirmTitle`),
      description: resolveText(`${BASE}.refresh.confirmBody`),
      confirmLabel: resolveText(`${BASE}.refresh.confirm`),
      cancelLabel: resolveText(`${BASE}.refresh.cancel`),
      tone: 'default',
      onConfirm: async () => {
        setRefreshNote('idle')
        setRefreshFailureCode('unknown')
        previousVersionRef.current = revision?.latestVersion ?? null
        setRefreshRunning(true)
        const result = await client.refresh()
        if (result.state !== 'queued') {
          setRefreshRunning(false)
          setRefreshFailureCode(result.state === 'not-allowed' ? result.reasonCode : result.reasonCode)
          setRefreshNote('failed')
        }
      }
    })
  }, [confirm, client, resolveText, revision])

  const running = refreshRunning || (revision?.generating ?? false)
  const canRefresh = revision?.canRefresh === true && !running && !revisionLoading

  if (view === 'history') {
    return (
      <div className="rooster-page">
        <RoosterTopBar
          resolveText={resolveText}
          view="history"
          onOpenAnalysis={onOpenAnalysis}
          onOpenHistory={onOpenHistory}
          canRefresh={false}
          refreshRunning={false}
          onRefresh={onRefresh}
        />
        <main className="rooster-page__body">
          <RoosterHistoryView client={client} resolveText={resolveText} onOpenRecord={onOpenRecord} />
        </main>
      </div>
    )
  }

  const latestEntry = revision?.versions.find((entry) => entry.version === revision.latestVersion)
  const oldVersionNote = revision !== null && revision.version < revision.latestVersion && latestEntry !== undefined
    ? resolveText(
      latestEntry.manualRefresh ? `${BASE}.version.oldBannerManual` : `${BASE}.version.oldBanner`,
      {
        version: revision.version,
        latest: revision.latestVersion,
        time: time.compact(latestEntry.publishedAt)
      }
    )
    : null
  const heroBanners: RoosterHeroBanner[] = []
  if (oldVersionNote !== null) heroBanners.push({ tone: 'info', text: oldVersionNote })
  if (revision !== null && running) {
    heroBanners.push({
      tone: 'info',
      text: `${resolveText(`${BASE}.refresh.running`)} ${resolveText(`${BASE}.refresh.keep`, { version: String(revision.version) })}`
    })
  }
  if (revision !== null && refreshNote === 'failed') {
    heroBanners.push({
      tone: 'bad',
      text: resolveText(`${BASE}.refresh.failed`, {
        reason: resolveText(`${BASE}.refresh.failure.${refreshFailureKey(refreshFailureCode)}`),
        version: revision.version
      })
    })
  }

  return (
    <div className="rooster-page rooster-page--analysis">
      <RoosterTopBar
        resolveText={resolveText}
        view="analysis"
        onOpenAnalysis={onOpenAnalysis}
        onOpenHistory={onOpenHistory}
        {...(revision === null ? {} : {
          version: {
            current: revision.version,
            latest: revision.latestVersion,
            versions: revision.versions,
            onSelect: onSelectVersion
          }
        })}
        canRefresh={canRefresh}
        refreshRunning={running}
        onRefresh={onRefresh}
        {...(revision === null ? {} : { onOpenMore: () => { setMoreOpen(true) } })}
      />
      <main className="rooster-page__body rooster-page__body--analysis">
        {derivedTarget !== null ? (
          revisionError ? (
            <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.unreadable`)}>
              <StateView
                state="error"
                reasonCode="unreadable"
                productTitle={{ key: 'pages.roosterAnalysis.state.unreadableTitle', resolve: resolveText }}
                productReason={{ key: 'pages.roosterAnalysis.state.unreadableBody', resolve: resolveText }}
                action={{
                  labelKey: STATE_VIEW_ACTION_KEYS.retry,
                  onSelect: () => {
                    const current = derivedTarget
                    if (current === null) return
                    setRevisionError(false)
                    setRevisionLoading(true)
                    void client.revision(current).then((result) => {
                      setRevisionLoading(false)
                      if (result.recordId === '') { setRevisionError(true); return }
                      setRevision(result)
                    })
                  }
                }}
              />
            </PlainAnalysisLayout>
          ) : revisionLoading || revision === null ? (
            <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.loading`)}>
              <LoadingState label={resolveText(`${BASE}.state.loading`)} />
            </PlainAnalysisLayout>
          ) : (
            <>
              <RoosterAnalysisView revision={revision} resolveText={resolveText} banners={heroBanners} />
              <RoosterMoreDrawer open={moreOpen} onClose={() => { setMoreOpen(false) }} revision={revision} resolveText={resolveText} />
            </>
          )
        ) : today === null ? (
          <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.loading`)}>
            <LoadingState label={resolveText(`${BASE}.state.loading`)} />
          </PlainAnalysisLayout>
        ) : today.state === 'not-yet' ? (
          <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.notYet`)}>
            <StateView
              state="empty"
              reasonCode="not-yet"
              productTitle={{ key: 'pages.roosterAnalysis.state.notYetTitle', resolve: resolveText }}
              productReason={{ key: 'pages.roosterAnalysis.state.notYetBody', resolve: resolveText }}
            />
          </PlainAnalysisLayout>
        ) : today.state === 'running' ? (
          <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.loading`)}>
            <LoadingState label={resolveText(`${BASE}.state.running`)} />
            <div className="small">{resolveText(`${BASE}.state.runningAfter`)}</div>
          </PlainAnalysisLayout>
        ) : today.state === 'retrying' ? (
          <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.loading`)}>
            <LoadingState label={resolveText(`${BASE}.state.retrying`, { attempt: today.attempt })} />
            <div className="small">{resolveText(`${BASE}.state.runningAfter`)}</div>
          </PlainAnalysisLayout>
        ) : today.state === 'failed' ? (
          <div className="rooster-analysis">
            <div className="page">
              <div className="layout">
                <RoosterRail revision={null} resolveText={resolveText} />
                <div className="stack top-stack">
                  <section className="panel">
                    <div className="panel-b">
                      {/* 平台 StateView 守卫把 error.operation-failed 定为必须带动作（白名单仅 retry）；产品设计里失败态无动作，按守卫保留真实的重新读取。 */}
                      <StateView
                        state="error"
                        reasonCode="operation-failed"
                        productTitle={{ key: 'pages.roosterAnalysis.state.failedTitle', resolve: resolveText }}
                        productReason={{
                          key: 'pages.roosterAnalysis.state.failedBody',
                          params: { reason: resolveText(reasonKey(today.failureCode)) },
                          resolve: resolveText
                        }}
                        productActionLabel={{ key: 'pages.roosterAnalysis.state.retry', resolve: resolveText }}
                        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void reloadToday() } }}
                      />
                    </div>
                  </section>
                  <section className="panel">
                    <div className="panel-h"><h2>{resolveText(`${BASE}.state.previousTitle`)}</h2></div>
                    <div className="panel-b">
                      {previous === undefined ? (
                        <LoadingState label={resolveText(`${BASE}.state.loading`)} />
                      ) : previous === null ? (
                        <div className="miss">{resolveText(`${BASE}.state.previousNone`)}</div>
                      ) : (
                        <>
                          <div className="meta"><span>{resolveText(`${BASE}.state.previousAt`, { time: time.compact(previous.publishedAt) })}</span></div>
                          <div className="line">{previousLineOf(previous, resolveText)}</div>
                        </>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </div>
          </div>
        ) : today.state === 'unavailable' ? (
          <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.unreadable`)}>
            <StateView
              state="error"
              reasonCode="unreadable"
              productTitle={{ key: 'pages.roosterAnalysis.state.unreadableTitle', resolve: resolveText }}
              productReason={{ key: 'pages.roosterAnalysis.state.unreadableBody', resolve: resolveText }}
              action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void reloadToday() } }}
            />
          </PlainAnalysisLayout>
        ) : (
          <PlainAnalysisLayout resolveText={resolveText} kpiState={resolveText(`${BASE}.portrait.kpiState.loading`)}>
            <LoadingState label={resolveText(`${BASE}.state.loading`)} />
          </PlainAnalysisLayout>
        )}
      </main>
    </div>
  )
}
