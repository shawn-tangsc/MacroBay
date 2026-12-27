import type { ReactElement } from 'react'

import { LoadingSpinner } from '@platform/ui/components/loading'

import { CrewStation } from './CrewStation'
import { NEWSROOM_CREW } from './newsroomCrewModel'
import {
  newsroomKey,
  newsroomFlowOfSchema,
  stepOf,
  stepCountOf,
  stepsOfFlow,
  type NewsroomResolveText,
  type NewsroomRuntimeView
} from './newsroomModel'

export type CrewBoardProps = Readonly<{
  runtime: NewsroomRuntimeView
  resolveText: NewsroomResolveText
}>

/**
 * 6 工位班组：状态只跟真实运行单的当前棒负责人（只有苍鳞/墨鳞的棒对应工位忙 + on-chain）；
 * 无单/已发全待命，巳蛇的棒 0 个在忙；动画在 CSS 里默认常驻，不按忙闲门控。
 */
export function CrewBoard(props: CrewBoardProps): ReactElement {
  const { runtime, resolveText: t } = props
  const running = runtime.state === 'running'
  const flow = running ? newsroomFlowOfSchema(runtime.latest.schema) : 'legacy-8'
  const stepCount = stepCountOf(flow)
  const writerIds = new Set<string>(stepsOfFlow(flow).map((step) => step.who))
  const currentStep = running ? runtime.latest.currentStep : undefined
  const owner = currentStep === undefined ? undefined : stepOf(currentStep.index, flow).who
  const chainOwner = owner === 'cang' || owner === 'mo' ? owner : undefined
  const busyCount = chainOwner === undefined ? 0 : 1
  const live = runtime.state === 'loading'
    ? <span className="crew-live" aria-label={t(newsroomKey('loading'))}><LoadingSpinner size="sm" /></span>
    : runtime.state === 'running'
      ? <span className="crew-live"><i></i>{t(newsroomKey('crew.liveBusy'), { n: busyCount })}</span>
      : runtime.state === 'idle'
        ? <span className="crew-live"><i></i>{t(newsroomKey('crew.liveIdle'))}</span>
        : <span className="crew-live"><i></i>{t(newsroomKey('crew.liveUnavailable'))}</span>
  return (
    <div className="crew" id="crew">
      <div className="crew-h">
        <span className="crew-t">{t(newsroomKey('crew.title'))}</span>
        <span className="crew-n">{t(newsroomKey('crew.count'), { n: NEWSROOM_CREW.length })}</span>
        {live}
      </div>
      <div className="crew-grid">
        {NEWSROOM_CREW.map((member, index) => {
          const busy = chainOwner === member.id
          const statusKey = busy
            ? 'crew.statusBusy'
            : runtime.state === 'loading'
              ? 'loading'
              : runtime.state === 'unavailable'
                ? 'crew.liveUnavailable'
                : 'crew.statusIdle'
          return (
            <CrewStation
              key={member.id}
              member={member}
              memberIndex={index}
              status={t(newsroomKey(statusKey))}
              busy={busy}
              onChain={running && chainOwner === member.id}
              showChainSuffix={running && member.kind === 'chain' && writerIds.has(member.id)}
              chainSuffixN={stepCount}
              resolveText={t}
            />
          )
        })}
      </div>
    </div>
  )
}
