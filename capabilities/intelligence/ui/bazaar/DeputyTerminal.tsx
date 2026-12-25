import type { ReactElement } from 'react'

import { DeputyBadge } from './DeputyBadge'
import type { MonkeySquadMemberTone, MonkeySquadStatus } from '../../contracts/monkeySquadStatus'

export type DeputyTerminalProps = Readonly<{
  tone: MonkeySquadMemberTone
  name: string
  role: string
  status: MonkeySquadStatus
  statusText: string
  /** 该成员自己的真实任务标题；无真实标题传空串（留空，不编）。 */
  taskTitle: string
  animate: boolean
  reducedMotion: boolean
  slot: number
}>

/**
 * 班组一张小弟卡（申猴·情报黑市左舞台）：头像、名字、状态药丸、岗位、自己的任务名槽。
 * 只读、不可点；只有真实 running 显示头像/状态点动画；无假进度条（`.meter` 已删除）。
 */
export function DeputyTerminal(props: DeputyTerminalProps): ReactElement {
  const { tone, name, role, status, statusText, taskTitle, animate, reducedMotion, slot } = props
  const running = status === 'running'
  return (
    <div className={`dep tone-${tone} is-${status}`}>
      <div className="row">
        <DeputyBadge tone={tone} animate={animate && running} reducedMotion={reducedMotion} slot={slot} />
        <div className="who">
          <div className="n">
            <span className="name" title={name}>{name}</span>
            <span className="st">{running ? <i className="dot" /> : null}{statusText}</span>
          </div>
          <div className="r" title={role}>{role}</div>
        </div>
      </div>
      <div className="dep-title" {...(taskTitle === '' ? {} : { title: taskTitle })}>{taskTitle}</div>
    </div>
  )
}
