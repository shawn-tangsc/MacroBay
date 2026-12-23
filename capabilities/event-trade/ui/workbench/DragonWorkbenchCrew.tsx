import { useEffect, useId, useState, type ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import {
  readDragonWorkbenchWorkLog,
  type DragonWorkbenchWorkLogRow,
  type DragonWorkbenchWorkLogStatus
} from './dragonWorkbenchWorkLog'

/**
 * 辰龙工作台的「小弟」区（设计占位）：逆鳞·读数 / 龙须·情景，状态固定「待命」。
 * 页签「小弟 / 工作」切换；工作记录走平台 agentHall 读口（同戌狗 / 丑牛的工作记录）。
 */
const DRAGON_TRAIT_INNER: string = "<defs><mask id=\"__MASK__\" maskUnits=\"userSpaceOnUse\" x=\"-25\" y=\"-25\" width=\"150\" height=\"150\"><rect x=\"-25\" y=\"-25\" width=\"150\" height=\"150\" fill=\"#fff\"/><path class=\"eye-l\" d=\"M38.48 45.63L38.43 44.69L38.61 43.77L39.03 42.93L39.66 42.23L40.44 41.71L41.33 41.41L42.27 41.35L43.19 41.54L44.03 41.96L44.73 42.58L45.25 43.37L45.55 44.26L47.52 54.37L47.57 55.31L47.39 56.23L46.97 57.07L46.34 57.77L45.56 58.29L44.67 58.59L43.73 58.65L42.81 58.46L41.97 58.04L41.27 57.42L40.75 56.63L40.45 55.74z\" fill=\"#000\"/><path class=\"eye-r\" d=\"M52.72 44.11L52.63 43.26L52.78 42.41L53.13 41.62L53.68 40.96L54.38 40.46L55.19 40.16L56.05 40.07L56.9 40.22L57.68 40.57L58.34 41.12L58.85 41.82L59.15 42.63L61.28 51.89L61.37 52.74L61.22 53.59L60.87 54.38L60.32 55.04L59.62 55.54L58.81 55.84L57.95 55.93L57.1 55.78L56.32 55.43L55.66 54.88L55.15 54.18L54.85 53.37z\" fill=\"#000\"/></mask></defs><g class=\"figure\" mask=\"url(#__MASK__)\"><g class=\"part\" data-role=\"body\" data-px=\"43\" data-py=\"68\"><path d=\"M55.0 68.0L54.7 70.7L53.8 73.2L52.4 75.5L50.5 77.4L48.2 78.8L45.7 79.7L43.0 80.0L40.3 79.7L37.8 78.8L35.5 77.4L33.6 75.5L32.2 73.2L31.3 70.7L31.0 68.0L31.3 65.3L32.2 62.8L33.6 60.5L35.5 58.6L37.8 57.2L40.3 56.3L43.0 56.0L45.7 56.3L48.2 57.2L50.5 58.6L52.4 60.5L53.8 62.8L54.7 65.3z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"head\" data-px=\"51\" data-py=\"50\"><path d=\"M67.0 50.0L66.6 53.1L65.4 56.1L63.5 58.7L61.0 60.9L57.9 62.6L54.6 63.6L51.0 64.0L47.4 63.6L44.1 62.6L41.0 60.9L38.5 58.7L36.6 56.1L35.4 53.1L35.0 50.0L35.4 46.9L36.6 43.9L38.5 41.3L41.0 39.1L44.1 37.4L47.4 36.4L51.0 36.0L54.6 36.4L57.9 37.4L61.0 39.1L63.5 41.3L65.4 43.9L66.6 46.9z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"snout\" data-px=\"70\" data-py=\"56\"><path d=\"M86.5 59.6L85.7 61.3L84.3 62.6L82.3 63.7L79.8 64.3L77.0 64.5L74.0 64.3L70.9 63.7L68.0 62.7L65.3 61.4L62.9 59.8L61.1 58.0L59.9 56.1L59.4 54.2L59.5 52.4L60.3 50.7L61.7 49.4L63.7 48.3L66.2 47.7L69.0 47.5L72.0 47.7L75.1 48.3L78.0 49.3L80.7 50.6L83.1 52.2L84.9 54.0L86.1 55.9L86.6 57.8z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"hornL\" data-px=\"40\" data-py=\"32\"><path d=\"M43.0 34.0L31.0 10.0L35.0 8.0L41.0 20.0L45.0 10.0L49.0 12.0L47.0 32.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"hornR\" data-px=\"66\" data-py=\"32\"><path d=\"M57.0 32.0L59.0 10.0L63.0 8.0L65.0 20.0L71.0 10.0L75.0 14.0L63.0 34.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"whiskL\" data-px=\"30\" data-py=\"48\"><path d=\"M35.0 50.0L15.0 42.0L13.0 48.0L17.0 52.0L33.0 54.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"whiskLtip\" data-px=\"18\" data-py=\"40\"><path d=\"M15.0 42.0L11.5 34.0L17.0 32.0L23.0 42.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"whiskR\" data-px=\"78\" data-py=\"62\"><path d=\"M77.0 62.0L96.0 70.0L95.0 74.0L89.0 74.0L75.0 66.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><g class=\"part\" data-role=\"whiskRtip\" data-px=\"90\" data-py=\"72\"><path d=\"M96.0 70.0L96.0 78.0L96.0 80.0L89.0 72.0z\" fill=\"currentColor\" stroke-width=\"0\"/></g><path d=\"M53.5 54.0L53.4 54.7L53.1 55.4L52.5 56.0L51.8 56.5L51.0 56.9L50.0 57.1L49.0 57.2L48.0 57.1L47.0 56.9L46.2 56.5L45.5 56.0L44.9 55.4L44.6 54.7L44.5 54.0L44.6 53.3L44.9 52.6L45.5 52.0L46.2 51.5L47.0 51.1L48.0 50.9L49.0 50.8L50.0 50.9L51.0 51.1L51.8 51.5L52.5 52.0L53.1 52.6L53.4 53.3z\" fill=\"currentColor\" fill-opacity=\"0.7\" stroke-width=\"0\"/><path d=\"M63.5 58.0L63.4 58.7L63.1 59.4L62.5 60.0L61.8 60.5L61.0 60.9L60.0 61.1L59.0 61.2L58.0 61.1L57.0 60.9L56.2 60.5L55.5 60.0L54.9 59.4L54.6 58.7L54.5 58.0L54.6 57.3L54.9 56.6L55.5 56.0L56.2 55.5L57.0 55.1L58.0 54.9L59.0 54.8L60.0 54.9L61.0 55.1L61.8 55.5L62.5 56.0L63.1 56.6L63.4 57.3z\" fill=\"currentColor\" fill-opacity=\"0.7\" stroke-width=\"0\"/><path d=\"M51.0 62.0L50.9 62.6L50.6 63.2L50.1 63.7L49.5 64.2L48.7 64.5L47.9 64.7L47.0 64.8L46.1 64.7L45.3 64.5L44.5 64.2L43.9 63.7L43.4 63.2L43.1 62.6L43.0 62.0L43.1 61.4L43.4 60.8L43.9 60.3L44.5 59.8L45.3 59.5L46.1 59.3L47.0 59.2L47.9 59.3L48.7 59.5L49.5 59.8L50.1 60.3L50.6 60.8L50.9 61.4z\" fill=\"currentColor\" fill-opacity=\"0.7\" stroke-width=\"0\"/><path d=\"M77.1 69.5L75.3 72.1L72.9 74.1L69.9 75.6L66.7 76.3L63.2 76.4L59.7 75.7L56.4 74.4L53.4 72.4L50.9 69.9L49.1 67.0L47.9 63.8L47.4 60.6L47.8 57.4L48.9 54.5L50.7 51.9L53.1 49.9L56.1 48.4L59.3 47.7L62.8 47.6L66.3 48.3L69.6 49.6L72.6 51.6L75.1 54.1L76.9 57.0L78.1 60.2L78.6 63.4L78.2 66.6z\" fill=\"currentColor\" fill-opacity=\"0.22\" style=\"mix-blend-mode:multiply\" stroke-width=\"0\"/><path d=\"M49.2 35.9L49.8 38.0L49.8 40.3L49.3 42.6L48.3 44.7L46.8 46.6L44.9 48.1L42.7 49.3L40.4 50.0L37.9 50.1L35.6 49.8L33.4 49.0L31.4 47.7L29.9 46.1L28.8 44.1L28.2 42.0L28.2 39.7L28.7 37.4L29.7 35.3L31.2 33.4L33.1 31.9L35.3 30.7L37.6 30.0L40.1 29.9L42.4 30.2L44.6 31.0L46.6 32.3L48.1 33.9z\" fill=\"currentColor\" fill-opacity=\"0.42\" style=\"mix-blend-mode:screen\" stroke-width=\"0\"/></g>"

const MEMBERS = [
  { tone: 'nilin', name: '逆鳞 · 读数', duty: '宏观读数' },
  { tone: 'longxu', name: '龙须 · 情景', duty: '情景预案' }
] as const

const STATUS_LABELS: Readonly<Record<DragonWorkbenchWorkLogStatus, string>> = {
  queued: '排队中',
  running: '进行中',
  succeeded: '已完成',
  failed: '失败',
  stopped: '已停止',
  skipped: '已跳过',
  refused: '已拒绝',
  unknown: '未知'
}

const STATUS_TONES: Readonly<Record<DragonWorkbenchWorkLogStatus, string>> = {
  queued: 'wait',
  running: 'run',
  succeeded: 'ok',
  failed: 'bad',
  stopped: 'stop',
  skipped: 'stop',
  refused: 'wait',
  unknown: 'stop'
}

type LogView =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'ready'; rows: readonly DragonWorkbenchWorkLogRow[] }>
  | Readonly<{ state: 'error'; reasonCode: string }>

function CrewWorkLog(): ReactElement {
  const language = useShellLanguage()
  const timeZone = useShellTimeZone()
  const [view, setView] = useState<LogView>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setView({ state: 'loading' })
    void readDragonWorkbenchWorkLog(language).then((result) => {
      if (cancelled) return
      setView(result.state === 'available'
        ? { state: 'ready', rows: result.rows }
        : { state: 'error', reasonCode: result.reasonCode })
    }).catch(() => {
      if (!cancelled) setView({ state: 'error', reasonCode: 'worklog-unavailable' })
    })
    return () => { cancelled = true }
  }, [language, attempt])

  if (view.state === 'loading') {
    return <div className="dw-worklog"><LoadingState label="读取中" minHeight={60} /></div>
  }
  if (view.state === 'error') {
    return (
      <p className="dw-worklog-empty">
        工作记录拿不到（{view.reasonCode}）
        <button className="go" type="button" onClick={() => { setAttempt((value) => value + 1) }}>再试一次</button>
      </p>
    )
  }
  if (view.rows.length === 0) {
    return <p className="dw-worklog-empty">最近没有工作记录</p>
  }
  return (
    <div className="dw-worklog" role="list">
      {view.rows.map((row) => {
        const clock = formatShellClock(row.occurredAt, { timeZone })
        return (
          <div className="dw-log-row" role="listitem" key={row.key}>
            <span className="t">{clock ?? '—'}</span>
            <span className="msg" title={row.title ?? ''}>{row.title ?? '—'}</span>
            <span className={`st ${STATUS_TONES[row.status]}`}>{STATUS_LABELS[row.status]}</span>
          </div>
        )
      })}
    </div>
  )
}

export function DragonWorkbenchCrew(): ReactElement {
  const rawId = useId()
  const baseId = rawId.replace(/[^a-zA-Z0-9_-]/gu, '')
  const [tab, setTab] = useState<'crew' | 'work'>('crew')
  return (
    <>
      <div className="panel-h">
        <h2>辰龙 <span>小弟</span></h2>
        <div className="crew-tabs" role="tablist">
          <button
            aria-selected={tab === 'crew'}
            className={tab === 'crew' ? 'on' : ''}
            role="tab"
            type="button"
            onClick={() => { setTab('crew') }}
          >小弟</button>
          <button
            aria-selected={tab === 'work'}
            className={tab === 'work' ? 'on' : ''}
            role="tab"
            type="button"
            onClick={() => { setTab('work') }}
          >工作</button>
        </div>
      </div>
      {tab === 'work' ? <CrewWorkLog /> : (
        <div className="crew-body">
          <div className="crew-grid">
            {MEMBERS.map((member) => (
              <div className="member" key={member.tone}>
                <div className={`av av-${member.tone}`} role="img" aria-label="辰龙小弟">
                  <svg
                    className="av-svg trait-av"
                    data-animal="dragon"
                    data-seed="5"
                    viewBox="0 0 100 100"
                    fill="currentColor"
                    aria-hidden="true"
                    focusable="false"
                    dangerouslySetInnerHTML={{ __html: DRAGON_TRAIT_INNER.replace(/__MASK__/gu, `dragon-wb-av-${member.tone}-${baseId}`) }}
                  />
                </div>
                <div className="m-main">
                  <div className="nm">{member.name}</div>
                  <div className="duty">{member.duty}</div>
                </div>
                <span className="st idle">待命</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
