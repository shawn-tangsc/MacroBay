import type { ReactElement } from 'react'

import {
  NEWSROOM_STEPS,
  newsroomKey,
  stepActionOf,
  stepNameOf,
  whoTextOf,
  type NewsroomResolveText
} from './newsroomModel'

export type StepRailProps = Readonly<{
  activeIndex: number
  resolveText: NewsroomResolveText
}>

/** 固定 11 棒清单：顺序固定、不增不减；只有传入的当前棒高亮。 */
export function StepRail(props: StepRailProps): ReactElement {
  const { activeIndex, resolveText: t } = props
  return (
    <div className="flow">
      <h4>{t(newsroomKey('flow.title'))}</h4>
      <div className="steps">
        {NEWSROOM_STEPS.map((step, index) => {
          const on = index === activeIndex
          return (
            <div className={`step${on ? ' on' : ''}`} key={step.key}>
              <span className={`dot ${step.whoClass}`}>{index + 1}</span>
              <div className="sid">{t(newsroomKey('flow.sid'), { step: stepNameOf(step, t) })}</div>
              <div className="who">{whoTextOf(step.who, t)}</div>
              <div className="act">{stepActionOf(step, t)}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
