import type { ReactElement } from 'react'

import snakeStage from './assets/snake-stage.png'
import daotongOrb from './assets/daotong-orb.png'
import { CrewBoard } from './CrewBoard'
import { StageCanvas } from './StageCanvas'
import {
  dispatchLineText,
  handoffArrowText,
  handoffStepText,
  newsroomKey,
  snakeStatusParts,
  stepOf,
  whoTextOf,
  type NewsroomResolveText,
  type NewsroomStaticSnapshot
} from './newsroomModel'

export type StagePanelProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  stepIndex: number
  resolveText: NewsroomResolveText
  reducedMotion: boolean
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

/** 左舞台：立绘 + 全息 + 交接卡 + 巳蛇状态行 + 小道童调度行 + 6 工位。 */
export function StagePanel(props: StagePanelProps): ReactElement {
  const { snapshot, stepIndex, resolveText: t, reducedMotion } = props
  const step = stepOf(stepIndex)
  const status = snakeStatusParts(stepIndex, t)
  return (
    <aside className="stage-panel">
      <StageCanvas reducedMotion={reducedMotion} />
      <div className="scene" id="scene">
        <img className="hero" src={snakeStage} alt="" aria-hidden="true" />
        <div className="scene-fade" />
        <div className="holo" aria-hidden="true">
          <i className="ring r1" />
          <i className="ring r2" />
          <i className="ring r3" />
          <i className="sweep" />
          <i className="beam" />
        </div>
        <div className="handoff" aria-live="off">
          <div
            key={stepIndex}
            className={`card ${passClassOf(step.who)} ${whoClassOf(step.who)}`}
          >
            <div className="hc-top">
              <span className="hc-step">{handoffStepText(stepIndex, t)}</span>
              <span className="hc-who">{whoTextOf(step.who, t)}</span>
            </div>
            <div className="hc-title">{snapshot.featured.title}</div>
            <div className="hc-arrow">{handoffArrowText(stepIndex, t)}</div>
          </div>
        </div>
      </div>

      <div className="editor-status">
        <span className="dot" />
        <span className="who-mini">{t(newsroomKey('role.snake'))}</span>
        <span id="snakeStatus">{status.prefix}<b>{status.bold}</b>{status.suffix}</span>
      </div>

      <div className="dispatch" id="dispatch">
        <img className="d-orb" src={daotongOrb} alt="" aria-hidden="true" />
        <div className="d-body">
          <div className="d-name">
            {t(newsroomKey('dispatch.name'))}{' '}
            <span className="st"><i></i>{t(newsroomKey('dispatch.status'))}</span>
          </div>
          <div key={stepIndex} className="d-line swap">{dispatchLineText(stepIndex, t)}</div>
        </div>
      </div>

      <CrewBoard snapshot={snapshot} stepIndex={stepIndex} resolveText={t} reducedMotion={reducedMotion} />
    </aside>
  )
}
