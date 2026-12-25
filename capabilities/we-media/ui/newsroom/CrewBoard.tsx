import type { ReactElement } from 'react'


import { CrewStation } from './CrewStation'
import { NEWSROOM_CREW } from './newsroomCrewModel'
import {
  newsroomKey,
  stepOf,
  type NewsroomResolveText,
  type NewsroomRuntimeView
} from './newsroomModel'

export type CrewBoardProps = Readonly<{
  runtime: NewsroomRuntimeView
  resolveText: NewsroomResolveText
}>

/**
 * 6 工位班组（用户 2026-12-25 11:17）：默认 6 工位全忙、忙动画常驻（无单/已发/加载/读不到也如此）。
 * 有真实运行单时当前棒 owner 为苍鳞/墨鳞则对应工位加 on-chain 高亮；不恢复全员演示忙/自动换棒。
 */
export function CrewBoard(props: CrewBoardProps): ReactElement {
  const { runtime, resolveText: t } = props
  const running = runtime.state === 'running'
  const currentStep = running ? runtime.latest.currentStep : undefined
  const owner = currentStep === undefined ? undefined : stepOf(currentStep.index).who
  const chainId = owner === 'cang' || owner === 'mo' ? owner : undefined
  const busyCount = NEWSROOM_CREW.length
  const live = <span className="crew-live"><i></i>{t(newsroomKey('crew.liveBusy'), { n: busyCount })}</span>
  return (
    <div className="crew" id="crew">
      <div className="crew-h">
        <span className="crew-t">{t(newsroomKey('crew.title'))}</span>
        <span className="crew-n">{t(newsroomKey('crew.count'), { n: NEWSROOM_CREW.length })}</span>
        {live}
      </div>
      <div className="crew-grid">
        {NEWSROOM_CREW.map((member, index) => (
          <CrewStation
            key={member.id}
            member={member}
            memberIndex={index}
            status={t(newsroomKey('crew.statusBusy'))}
            busy
            showChainSuffix={chainId === member.id}
            resolveText={t}
          />
        ))}
      </div>
    </div>
  )
}
