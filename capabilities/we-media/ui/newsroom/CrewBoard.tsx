import type { ReactElement } from 'react'

import { LoadingSpinner } from '@platform/ui/components/loading'

import { CrewStation } from './CrewStation'
import { NEWSROOM_CREW, type CrewLine } from './newsroomCrewModel'
import {
  newsroomKey,
  stepOf,
  type NewsroomResolveText,
  type NewsroomRunningOrder,
  type NewsroomRuntimeView
} from './newsroomModel'

export type CrewBoardProps = Readonly<{
  runtime: NewsroomRuntimeView
  resolveText: NewsroomResolveText
}>

/** 6 工位班组：忙态只跟真实运行单的当前棒负责人（S1 只苍鳞/墨鳞可能忙）；无单/读不到全待命。 */
export function CrewBoard(props: CrewBoardProps): ReactElement {
  const { runtime, resolveText: t } = props
  const running = runtime.state === 'running'
  const latest: NewsroomRunningOrder | undefined = running ? runtime.latest : undefined
  const currentStep = latest?.currentStep
  const owner = currentStep === undefined ? undefined : stepOf(currentStep.index).who
  const busyIds = new Set<string>(owner === 'cang' || owner === 'mo' ? [owner] : [])
  const busyCount = busyIds.size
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
          const busy = busyIds.has(member.id)
          const lines: readonly CrewLine[] = busy && latest !== undefined
            ? [
              { labelKey: newsroomKey('crew.labels.sameOrder'), value: latest.title ?? t(newsroomKey('detail.titleEmpty')) },
              ...(latest.stepData === undefined
                ? []
                : [{ labelKey: newsroomKey('crew.labels.thisStep'), value: latest.stepData }])
            ]
            : []
          return (
            <CrewStation
              key={member.id}
              member={member}
              memberIndex={index}
              status={t(newsroomKey(busy ? 'crew.statusBusy' : 'crew.statusIdle'))}
              lines={lines}
              busy={busy}
              showChainSuffix={running && member.kind === 'chain'}
              resolveText={t}
            />
          )
        })}
      </div>
    </div>
  )
}
