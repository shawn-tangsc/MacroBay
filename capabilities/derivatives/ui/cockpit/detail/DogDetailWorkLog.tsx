import { useEffect, useId, useState } from 'react'

import { CardStatusLight, type CardStatusLightTone } from '@platform/ui/components/card-status-light'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { useDerivativesText } from '../../../i18n'
import {
  readDogDetailWorkLog,
  type DogDetailWorkLogRow,
  type DogDetailWorkLogStatus
} from './dogDetailWorkLogRead'

type WorkLogViewState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'ready'; rows: readonly DogDetailWorkLogRow[] }>
  | Readonly<{ state: 'error' }>

const STATUS_VIEW: Readonly<Record<DogDetailWorkLogStatus, Readonly<{ key: string; tone: 'ok' | 'run' | 'bad' | 'stop' | 'wait' }>>> = Object.freeze({
  queued: { key: 'dogDetail.worklog.status.queued', tone: 'stop' },
  running: { key: 'dogDetail.worklog.status.running', tone: 'run' },
  succeeded: { key: 'dogDetail.worklog.status.succeeded', tone: 'ok' },
  failed: { key: 'dogDetail.worklog.status.failed', tone: 'bad' },
  stopped: { key: 'dogDetail.worklog.status.stopped', tone: 'stop' },
  skipped: { key: 'dogDetail.worklog.status.skipped', tone: 'stop' },
  refused: { key: 'dogDetail.worklog.status.refused', tone: 'wait' },
  unknown: { key: 'dogDetail.worklog.status.unknown', tone: 'stop' }
})

const TRIGGER_KEY: Readonly<Record<'ai' | 'rule', string>> = Object.freeze({
  ai: 'dogDetail.worklog.triggerAi',
  rule: 'dogDetail.worklog.triggerRule'
})

/**
 * 戌狗详情页「工作记录」块（2026-12-24，规格 v1）：
 * 照片下方、值班条上方；只读列表，行不是按钮、没有 hover/点击；加载/空/读失败走平台组件。
 * 数据只来自 `agentHall.list` + `copy`（`dogDetailWorkLogRead`），不轮询、不编样例。
 */
export function DogDetailWorkLog(): React.JSX.Element {
  const { resolve, language } = useDerivativesText()
  const timeZone = useShellTimeZone()
  const titleId = useId()
  const [view, setView] = useState<WorkLogViewState>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const objectFallback = resolve('dogDetail.worklog.objectMissing')

  useEffect(() => {
    let cancelled = false
    void readDogDetailWorkLog({ language, objectFallback }).then((result) => {
      if (cancelled) return
      setView(result.state === 'available' ? { state: 'ready', rows: result.rows } : { state: 'error' })
    }).catch(() => {
      if (!cancelled) setView({ state: 'error' })
    })
    return () => { cancelled = true }
  }, [language, objectFallback, attempt])

  const retry = (): void => {
    setView({ state: 'loading' })
    setAttempt((value) => value + 1)
  }
  const rows = view.state === 'ready' ? view.rows : []
  const tone: CardStatusLightTone = view.state === 'error'
    ? 'bad'
    : view.state === 'ready' && rows.length > 0 ? 'ok' : 'muted'
  const title = resolve('dogDetail.worklog.title')

  return (
    <section className="zd-worklog" id="worklog" aria-labelledby={titleId}>
      <div className="zd-worklog__head">
        <CardStatusLight tone={tone} />
        <h2 className="zd-worklog__title" id={titleId}>{title}</h2>
      </div>
      {view.state === 'loading' ? (
        <div className="zd-worklog__state">
          <LoadingState label={resolve('dogDetail.worklog.loading')} size="sm" />
        </div>
      ) : view.state === 'error' ? (
        <div className="zd-worklog__state">
          <StateView
            state="error"
            reasonCode="unreadable"
            size="sm"
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: retry }}
            productTitle={{ key: 'derivatives.worklog.errorTitle', resolve }}
            productReason={{ key: 'derivatives.worklog.errorBody', resolve }} />
        </div>
      ) : rows.length === 0 ? (
        <div className="zd-worklog__state">
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="sm"
            productTitle={{ key: 'derivatives.worklog.emptyTitle', resolve }}
            productReason={{ key: 'derivatives.worklog.emptyBody', resolve }} />
        </div>
      ) : (
        <ul className="zd-worklog__list" tabIndex={rows.length > 3 ? 0 : undefined} aria-label={title}>
          {rows.map((row) => {
            const status = STATUS_VIEW[row.status]
            const clock = formatShellClock(row.occurredAt, { timeZone })
            const validTime = Number.isFinite(Date.parse(row.occurredAt))
            const splitClock = clock === null ? undefined : clock.includes(' ') ? clock.split(' ') : [clock]
            const objectText = row.object ?? objectFallback
            return (
              <li className="wl-row" key={row.key}>
                <time className="wl-time" {...(validTime ? { dateTime: row.occurredAt } : {})}>
                  {splitClock === undefined || splitClock.length === 1
                    ? (splitClock?.[0] ?? '—')
                    : <><span>{splitClock[0]}</span><span>{splitClock[1]}</span></>}
                </time>
                <div className="wl-main">
                  <div className="wl-line wl-line1">
                    <span className="wl-object" title={objectText}>{objectText}</span>
                    <span className={`wl-status ${status.tone}`}>{resolve(status.key)}</span>
                  </div>
                  {row.trigger === undefined && row.summary === undefined ? null : (
                    <div className="wl-line wl-line2">
                      {row.trigger === undefined ? null : (
                        <span className={`wl-trigger${row.trigger === 'rule' ? ' rule' : ''}`}>
                          {resolve(TRIGGER_KEY[row.trigger])}
                        </span>
                      )}
                      {row.summary === undefined ? null : (
                        <span className="wl-summary" title={row.summary}>{row.summary}</span>
                      )}
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
