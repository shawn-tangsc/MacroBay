import { useEffect, useState, type ReactElement } from 'react'

import { LoadingSpinner } from '@platform/ui/components/loading'

import snakeOrb from './assets/snake-orb.png'
import {
  newsroomKey,
  type NewsroomBoardState,
  type NewsroomResolveText,
  type NewsroomRuntimeView
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type NewsroomTopBarProps = Readonly<{
  board: NewsroomBoardState
  runtime: NewsroomRuntimeView
  resolveText: NewsroomResolveText
  time: NewsroomTime
  paused?: boolean
}>

/** 顶栏：品牌 + 三枚药丸（运行态 / 发帖库计数 / 时钟）。加载与读不到时不写 0。 */
export function NewsroomTopBar(props: NewsroomTopBarProps): ReactElement {
  const { board, runtime, resolveText: t, time, paused = false } = props
  const [now, setNow] = useState<Date>(() => new Date())
  useEffect(() => {
    if (paused) return undefined
    const id = setInterval(() => { setNow(new Date()) }, 1000)
    return () => { clearInterval(id) }
  }, [paused])

  const runtimePill = runtime.state === 'loading'
    ? <div className="pill" aria-label={t(newsroomKey('loading'))}><LoadingSpinner size="sm" /></div>
    : runtime.state === 'running'
      ? <div className="pill live">{t(newsroomKey('pill.busy'), { n: runtime.count })}</div>
      : runtime.state === 'idle'
        ? <div className="pill state">{t(newsroomKey('pill.idle'))}</div>
        : <div className="pill state">{t(newsroomKey('pill.runUnavailable'))}</div>

  const sourcePill = board.state === 'loading'
    ? <div className="pill" aria-label={t(newsroomKey('loading'))}><LoadingSpinner size="sm" /></div>
    : board.state === 'ready'
      ? <div className="pill">{t(newsroomKey('pill.source'), { published: board.counts.published, drafting: board.counts.drafting })}</div>
      : <div className="pill">{t(newsroomKey('pill.sourceUnavailable'))}</div>

  return (
    <header className="top" data-run-state={runtime.state} data-paused={paused}>
      <div className="brand">
        <img className="mark" src={snakeOrb} alt="" aria-hidden="true" />
        <div>
          <h1>{t(newsroomKey('brand.title'))} <em>{t(newsroomKey('brand.badge'))}</em></h1>
          <div className="sub">{t(newsroomKey('brand.sub'))}</div>
        </div>
      </div>
      <div className="pills">
        {runtimePill}
        {sourcePill}
        <div className="pill">{time.clock(now)}</div>
      </div>
    </header>
  )
}
