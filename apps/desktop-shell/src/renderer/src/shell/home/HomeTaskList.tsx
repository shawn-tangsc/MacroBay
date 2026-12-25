/**
 * 首页任务区：按日分组渲染（日期标题带条数与当日 token 合计）与可点击任务行。
 * 分组标题的吸顶样式在 home.css；这里只负责数据与无障碍名。
 */
import type { ReactElement } from 'react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'

import { platformText } from '../../i18n/platformText'
import { formatTokenCount } from '../agent-hall/usage'
import type { ResolvedHomeTask } from './homeScreenText'
import { fillTemplate } from './homeText'

export type HomeTaskGroup = Readonly<{
  day: string
  items: readonly ResolvedHomeTask[]
  tokenTotal: number | undefined
}>

export function HomeTaskItem({
  task,
  avatarUrl,
  onOpen,
  selected,
  openLabel
}: Readonly<{
  task: ResolvedHomeTask
  avatarUrl: string | undefined
  onOpen?: () => void
  selected?: boolean
  openLabel?: string
}>): ReactElement {
  const failed = task.tone === 'fail'
  const body = (
    <>
      {avatarUrl === undefined ? null : <img className="mbh-tav" src={avatarUrl} alt="" draggable={false} />}
      <span className="mbh-tbody">
        <span className="mbh-who">
          <span className="mbh-whoname">{task.actorName}</span>
          <span className="mbh-time">{task.time}</span>
        </span>
        <span className="mbh-jobrow">
          <span className="mbh-job">{task.job}</span>
          {task.tokenLabel === undefined ? null : <span className="mbh-tok">{task.tokenLabel}</span>}
          <span className={failed ? 'mbh-badge is-fail' : task.tone === 'token' ? 'mbh-badge is-token' : 'mbh-badge'}>
            {task.badge}
          </span>
        </span>
        <span className="mbh-title">{task.title === undefined ? '' : `「${task.title}」`}</span>
        <span className="mbh-note">{task.note ?? ''}</span>
      </span>
    </>
  )
  if (onOpen === undefined) return <div className="mbh-task">{body}</div>
  return (
    <button
      type="button"
      className={`mbh-task mbh-task--clickable${selected === true ? ' is-selected' : ''}`}
      aria-label={openLabel}
      aria-haspopup="dialog"
      {...(selected === true ? { 'aria-current': 'true' as const } : {})}
      onClick={onOpen}
    >
      {body}
    </button>
  )
}

export function HomeTaskGroups({
  language,
  groups,
  avatarById,
  selectedTaskId,
  onOpenTask
}: Readonly<{
  language: AppLanguage
  groups: readonly HomeTaskGroup[]
  avatarById: ReadonlyMap<string, string>
  selectedTaskId?: string | null
  onOpenTask?: (workKey: string) => void
}>): ReactElement {
  const copy = platformText[language].home
  return (
    <>
      {groups.map((group) => (
        <section className="mbh-day-group" key={group.day}>
          <div className="mbh-day-title">
            <span>{group.day}</span>
            <span className="mbh-day-count">{fillTemplate(copy.panels.taskCount, { count: group.items.length })}</span>
            {group.tokenTotal === undefined ? null : (
              <span className="mbh-day-tokens">
                {fillTemplate(copy.panels.dayTokens, { value: formatTokenCount(group.tokenTotal) })}
              </span>
            )}
          </div>
          <div className="mbh-day-grid">
            {group.items.map((task) => (
              <HomeTaskItem
                key={task.id}
                task={task}
                avatarUrl={task.actorId === undefined ? undefined : avatarById.get(task.actorId) ?? agentAvatarUrlOf(task.actorId)}
                {...(onOpenTask === undefined ? {} : {
                  onOpen: () => onOpenTask(task.id),
                  openLabel: fillTemplate(copy.panels.openTask, { name: task.actorName, job: task.job, badge: task.badge })
                })}
                selected={selectedTaskId === task.id}
              />
            ))}
          </div>
        </section>
      ))}
    </>
  )
}
