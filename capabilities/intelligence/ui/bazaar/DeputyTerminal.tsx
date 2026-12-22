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
}>

/** 青尾 / 墨尾一张卡：头像、名字、岗位码、状态、当前标题与底部扫描条（无终端文字区）。 */
export function DeputyTerminal(props: DeputyTerminalProps): ReactElement {
  const { who, name, role, status, title, animate, reducedMotion, slot } = props
  return (
    <div className={who === 'qing' ? 'dep qing' : 'dep mo'}>
      <div className="row">
        <DeputyBadge tone={who} animate={animate} reducedMotion={reducedMotion} slot={slot} />
        <div className="who">
          <div className="n">
            {name} <span className="st"><i />{status}</span>
          </div>
          <div className="r">{role}</div>
        </div>
      </div>
      <div className="dep-title">{title}</div>
      <div className="meter"><i /></div>
    </div>
  )
}
