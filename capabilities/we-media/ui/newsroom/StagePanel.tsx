import { useEffect, useRef, useState, type ReactElement } from 'react'

import { Button } from 'antd'

import { LoadingState } from '@platform/ui/components/loading'

import snakeStage from './assets/snake-stage.png'
import daotongOrb from './assets/daotong-orb.png'
import { CrewBoard } from './CrewBoard'
import { StageCanvas } from './StageCanvas'
import { WorkLogPanel } from './WorkLogPanel'
import {
  dispatchLineText,
  handoffArrowText,
  handoffStepText,
  newsroomKey,
  newsroomFlowOfSchema,
  snakeStatusParts,
  stepOf,
  whoTextOf,
  type NewsroomResolveText,
  type NewsroomRuntimeView,
  type NewsroomWorkLogState
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type StagePanelProps = Readonly<{
  runtime: NewsroomRuntimeView
  resolveText: NewsroomResolveText
  reducedMotion: boolean
  paused?: boolean
  onRetryRuntime: () => void
  workLogs: NewsroomWorkLogState
  onRetryWorkLogs: () => void
  time: NewsroomTime
}>

function passClassOf(who: 'snake' | 'cang' | 'mo'): string {
  if (who === 'cang') return 'pass-left'
  if (who === 'mo') return 'pass-right'
  return 'pass-center'
}

function whoClassOf(who: 'snake' | 'cang' | 'mo'): string {
  if (who === 'cang') return 'who-cang'
  if (who === 'mo') return 'who-mo'
  return 'who-si'
}

/** 左舞台：立绘 + 全息 + 交接卡 + 巳蛇状态行 + 小道童调度行 + 6 工位（真实运行态驱动）。 */
export function StagePanel(props: StagePanelProps): ReactElement {
  const { runtime, resolveText: t, reducedMotion, paused = false, onRetryRuntime, workLogs, onRetryWorkLogs, time } = props
  const running = runtime.state === 'running'
  const latest = running ? runtime.latest : undefined
  const flow = newsroomFlowOfSchema(latest?.schema)
  const currentName = latest?.currentStep?.name
  const stepIndex = latest?.currentStep?.index
  const hasStep = running && stepIndex !== undefined
  const step = hasStep ? stepOf(stepIndex, flow) : undefined
  const snakeStep = running && step?.who === 'snake'

  const previousStepRef = useRef<number | undefined>(undefined)
  const [animate, setAnimate] = useState(false)
  useEffect(() => {
    const previous = previousStepRef.current
    previousStepRef.current = hasStep ? stepIndex : undefined
    if (!hasStep || previous === undefined || previous === stepIndex) {
      setAnimate(false)
      return
    }
    setAnimate(true)
  }, [hasStep, stepIndex, latest?.workKey])

  const status = hasStep
    ? snakeStatusParts(stepIndex, t, flow, currentName)
    : undefined
  const editorStatus = runtime.state === 'loading'
    ? <LoadingState label={t(newsroomKey('loading'))} size="sm" layout="inline" />
    : runtime.state === 'running'
      ? hasStep && status !== undefined
        ? <>{status.prefix}<b>{status.bold}</b>{status.suffix}</>
        : <>{t(newsroomKey('editor.currentStepMissing'))}</>
      : runtime.state === 'idle'
        ? <>{t(newsroomKey('editor.idle'))}</>
        : <>{t(newsroomKey('editor.runUnavailable'))}</>

  const dispatchStatus = runtime.state === 'loading'
    ? <LoadingState label={t(newsroomKey('loading'))} size="sm" layout="inline" />
    : runtime.state === 'running'
      ? <>{t(newsroomKey('dispatch.status'))}</>
      : runtime.state === 'idle'
        ? <>{t(newsroomKey('dispatch.statusIdle'))}</>
        : <>{t(newsroomKey('dispatch.statusUnavailable'))}</>
  const dispatchLine = runtime.state === 'loading'
    ? ''
    : runtime.state === 'running'
      ? hasStep ? dispatchLineText(stepIndex, t, flow, currentName) : t(newsroomKey('dispatch.currentStepMissingLine'))
      : runtime.state === 'idle'
        ? t(newsroomKey('dispatch.idleLine'))
        : t(newsroomKey('dispatch.unavailableLine'))

  return (
    <aside className="stage-panel">
      <StageCanvas reducedMotion={reducedMotion} paused={paused} />
      <div className="scene" id="scene">
        <img className="hero" src={snakeStage} alt="" aria-hidden="true" />
        <div className="scene-fade" />
        <div className="holo" aria-hidden="true">
          <i className="ring r1" />
          <i className="ring r2" />
          <i className="ring r3" />
          <i className="sweep" />
        </div>
        {hasStep && step !== undefined && latest !== undefined ? (
          <div className="handoff" aria-live="off">
            <div
              key={`${latest.workKey}:${stepIndex}`}
              className={`card ${whoClassOf(step.who)}${animate ? ` ${passClassOf(step.who)}` : ''}`}
            >
              <div className="hc-top">
                <span className="hc-step">{handoffStepText(stepIndex, t, flow, currentName)}</span>
                <span className="hc-who">{whoTextOf(step.who, t)}</span>
              </div>
              <div className="hc-title">{latest.title ?? t(newsroomKey('detail.titleEmpty'))}</div>
              <div className="hc-arrow">{handoffArrowText(stepIndex, t, flow)}</div>
            </div>
          </div>
        ) : null}
      </div>

      <div className={`editor-status${snakeStep ? ' is-snake-running' : ''}`}>
        <span className="dot" />
        <span className="who-mini">{t(newsroomKey('role.snake'))}</span>
        <span id="snakeStatus">{editorStatus}</span>
        {runtime.state === 'unavailable' ? (
          <Button
            type="text"
            size="small"
            className="text-action editor-retry"
            aria-label={t(newsroomKey('action.retryRun'))}
            onClick={onRetryRuntime}
          >
            {t(newsroomKey('action.retry'))}
          </Button>
        ) : null}
      </div>

      <div className="dispatch" id="dispatch">
        <img className="d-orb" src={daotongOrb} alt="" aria-hidden="true" />
        <div className="d-body">
          <div className="d-name">
            {t(newsroomKey('dispatch.name'))}{' '}
            <span className="st"><i></i><span className="stt">{dispatchStatus}</span></span>
          </div>
          <div
            key={`${latest?.workKey ?? 'none'}:${hasStep ? stepIndex : 'none'}`}
            className={`d-line${animate && hasStep ? ' swap' : ''}`}
          >
            {dispatchLine}
          </div>
        </div>
      </div>

      <CrewBoard runtime={runtime} resolveText={t} />
      <WorkLogPanel state={workLogs} resolveText={t} time={time} onRetry={onRetryWorkLogs} />
    </aside>
  )
}
