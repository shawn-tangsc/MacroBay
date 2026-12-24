import type { ReactElement } from 'react'

import { DeputyBadge } from './DeputyBadge'

export type DeputyTerminalProps = Readonly<{
  who: 'qing' | 'mo'
  name: string
  role: string
  status: string
  title: string
  animate: boolean
  reducedMotion: boolean
  slot: number
  /** 没有真实任务状态读口时（inactive）：状态无脉冲、头像不动、扫描条只留静态轨道。 */
  idle?: boolean
}>

/** 青尾 / 墨尾一张卡：头像、名字、岗位码、状态、当前标题与底部静态轨道（无终端文字区；无真实任务状态读口时静默）。 */
export function DeputyTerminal(props: DeputyTerminalProps): ReactElement {
  const { who, name, role, status, title, animate, reducedMotion, slot, idle = false } = props
  return (
    <div className={(who === 'qing' ? 'dep qing' : 'dep mo') + (idle ? ' is-idle' : '')}>
      <div className="row">
        <DeputyBadge tone={who} animate={animate && !idle} reducedMotion={reducedMotion} slot={slot} />
        <div className="who">
          <div className="n">
            {name} <span className="st">{idle ? null : <i />}{status}</span>
          </div>
          <div className="r">{role}</div>
        </div>
      </div>
      <div className="dep-title">{title}</div>
      <div className="meter"><i /></div>
    </div>
  )
}
