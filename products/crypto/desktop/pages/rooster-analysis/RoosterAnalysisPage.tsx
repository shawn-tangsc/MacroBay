import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { useConfirm } from '@platform/ui/components/confirm'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView, STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state'

import type {
  RoosterRevisionView,
  RoosterTodayView
} from '../../shared/rooster/roosterAnalysis'
import { navigateAppShell } from '../../shared/navigation/productShellNavigation'
import { roosterClient, type RoosterClient } from '../../shared/rooster/roosterClient'
import { RoosterAnalysisView } from './RoosterAnalysisView'
import { RoosterHistoryView } from './RoosterHistoryView'
import { RoosterMoreDrawer } from './RoosterMoreDrawer'
import { RoosterTopBar } from './RoosterTopBar'
import { useRoosterTime } from '../../shared/rooster/roosterFormat'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string
type Target = Readonly<{ recordId: string; version: number }>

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

  const onBackToHall = useCallback(() => { navigateAppShell({ navKey: 'home' }) }, [])
  const onOpenHistory = useCallback(() => { setView('history') }, [])
  const onBackToAnalysis = useCallback(() => { setView('analysis') }, [])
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
          onBackToHall={onBackToHall}
          onBackToAnalysis={onBackToAnalysis}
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

  return (
    <div className="rooster-page">
      <RoosterTopBar
        resolveText={resolveText}
        view="analysis"
        onBackToHall={onBackToHall}
        onBackToAnalysis={onBackToAnalysis}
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
      <main className="rooster-page__body">
        {derivedTarget !== null ? (
          revisionError ? (
            <section className="rooster-panel">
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
            </section>
          ) : revisionLoading || revision === null ? (
            <section className="rooster-panel">
              <LoadingState label={resolveText(`${BASE}.state.loading`)} />
            </section>
          ) : (
            <>
              {oldVersionNote === null ? null : <div className="rooster-banner">{oldVersionNote}</div>}
              {refreshNote === 'failed' ? (
                <div className="rooster-banner rooster-banner--bad">
                  {resolveText(`${BASE}.refresh.failed`, {
                    reason: resolveText(`${BASE}.refresh.failure.${refreshFailureKey(refreshFailureCode)}`),
                    version: revision.version
                  })}
                </div>
              ) : null}
              <RoosterAnalysisView revision={revision} resolveText={resolveText} />
              <RoosterMoreDrawer open={moreOpen} onClose={() => { setMoreOpen(false) }} revision={revision} resolveText={resolveText} />
            </>
          )
        ) : today === null ? (
          <section className="rooster-panel">
            <LoadingState label={resolveText(`${BASE}.state.loading`)} />
          </section>
        ) : today.state === 'not-yet' ? (
          <section className="rooster-panel">
            <StateView
              state="empty"
              reasonCode="not-yet"
              productTitle={{ key: 'pages.roosterAnalysis.state.notYetTitle', resolve: resolveText }}
              productReason={{ key: 'pages.roosterAnalysis.state.notYetBody', resolve: resolveText }}
            />
          </section>
        ) : today.state === 'running' ? (
          <section className="rooster-panel">
            <LoadingState label={resolveText(`${BASE}.state.running`)} />
            <div className="rooster-panel__note">{resolveText(`${BASE}.state.runningAfter`)}</div>
          </section>
        ) : today.state === 'retrying' ? (
          <section className="rooster-panel">
            <LoadingState label={resolveText(`${BASE}.state.retrying`, { attempt: today.attempt })} />
            <div className="rooster-panel__note">{resolveText(`${BASE}.state.runningAfter`)}</div>
          </section>
        ) : today.state === 'failed' ? (
          <section className="rooster-panel">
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
          </section>
        ) : today.state === 'unavailable' ? (
          <section className="rooster-panel">
            <StateView
              state="error"
              reasonCode="unreadable"
              productTitle={{ key: 'pages.roosterAnalysis.state.unreadableTitle', resolve: resolveText }}
              productReason={{ key: 'pages.roosterAnalysis.state.unreadableBody', resolve: resolveText }}
              action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => { void reloadToday() } }}
            />
          </section>
        ) : (
          <section className="rooster-panel">
            <LoadingState label={resolveText(`${BASE}.state.loading`)} />
          </section>
        )}
      </main>
    </div>
  )
}
