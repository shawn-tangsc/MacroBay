import { useState, type ReactElement } from 'react'
import { X } from 'lucide-react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { IconButton } from '@platform/ui/components/icon-button'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import type { WorkLogActivitySnapshot } from '../../../../service/intelligence/store/workLogActivity'
import type { WorkLogActorStatus } from '../../../../contracts/workLog'
import type { WorkLogDetail, WorkLogListItem } from '../../../../service/intelligence/store/workLogStore'
import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { workLogActors } from '../../../../contracts/workLogActors'
import { agentRoles, allAgentRoles } from '../../../../contracts/agentRoles'
import { OX_DIVISION_LEAD_AGENT_ID, type OxDivisionMember, type OxDivisionMemberStatus } from '../../../../contracts/oxDivision'
import { splitHallRows } from './zodiacHallDivision'
import { actorAvatarOf } from './avatars'
import './zodiacHall.css'

/**
 * 十二生肖殿的**纯视图**（S4）：不拿 IPC、不建 hook，状态与动作都由调用方给。
 *
 * 三块按 hall §6–§7.2：状态条（12 只 + 祖师爷值班）、列表（一次工作一行，折叠后的那一行）、
 * 活动条（现在谁在干活，按 `work_key`）。
 *
 * 可见文案全部走 `resolveText(key, params)`；这里没有一个读者能看见的字面量。
 */
/**
 * 12 格状态文字（用户 2026-12-11）：今天 → HH:MM；不是今天 → MM-DD。
 * **不写「最近」**、不把日期和时间都塞进格子（放不下、会截断）。
 */
export function actorStatusText(iso: string, timeOf: (iso: string) => string, dayOf: (iso: string) => string): string {
  const day = dayOf(iso)
  return day === dayOf(new Date().toISOString()) ? timeOf(iso) : day.slice(5)
}

export const HALL_TEXT_KEYS = Object.freeze({
  title: 'pages.intelligence.portal.dashboard.workLog.hall.title',
  subtitle: 'pages.intelligence.portal.dashboard.workLog.hall.subtitle',
  retry: 'pages.intelligence.portal.dashboard.workLog.hall.retry',
  newRecords: 'pages.intelligence.portal.dashboard.workLog.hall.newRecords',
  unreadable: 'pages.intelligence.portal.dashboard.workLog.hall.unreadable',
  stalled: 'pages.intelligence.portal.dashboard.workLog.hall.stalled',
  disabled: 'pages.intelligence.portal.dashboard.workLog.hall.disabled',
  usage: 'pages.intelligence.portal.dashboard.workLog.hall.usage',
  ruleTrigger: 'pages.intelligence.portal.dashboard.workLog.hall.ruleTrigger',
  collapse: 'pages.intelligence.portal.dashboard.workLog.hall.collapse',
  expand: 'pages.intelligence.portal.dashboard.workLog.hall.expand',
  duty: 'pages.intelligence.portal.dashboard.workLog.hall.duty',
  records: 'pages.intelligence.portal.dashboard.workLog.hall.records',
  reconciled: 'pages.intelligence.portal.dashboard.workLog.hall.reconciled',
  close: 'pages.intelligence.portal.dashboard.workLog.hall.close',
  loadEarlier: 'pages.intelligence.portal.dashboard.workLog.hall.loadEarlier',
  activityTitle: 'pages.intelligence.portal.dashboard.workLog.hall.activityTitle',
  activityEmpty: 'pages.intelligence.portal.dashboard.workLog.hall.activityEmpty',
  activityUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.activityUnreadable',
  cursorReset: 'pages.intelligence.portal.dashboard.workLog.hall.cursorReset',
  openDetail: 'pages.intelligence.portal.dashboard.workLog.hall.openDetail',
  stepQueued: 'pages.intelligence.portal.dashboard.workLog.hall.stepQueued',
  stepPreparing: 'pages.intelligence.portal.dashboard.workLog.hall.stepPreparing',
  stepAnalyzing: 'pages.intelligence.portal.dashboard.workLog.hall.stepAnalyzing',
  stepPersisting: 'pages.intelligence.portal.dashboard.workLog.hall.stepPersisting',
  stepNotifying: 'pages.intelligence.portal.dashboard.workLog.hall.stepNotifying',
  stepRecovering: 'pages.intelligence.portal.dashboard.workLog.hall.stepRecovering',
  oxDivision: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivision',
  oxDivisionLead: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLead',
  oxDivisionNoActions: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoActions',
  oxDivisionNoMembers: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoMembers',
  oxDivisionLastAction: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLastAction',
  oxDivisionStatusIdle: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusIdle',
  oxDivisionStatusWorking: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusWorking',
  oxDivisionStatusDone: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusDone',
  oxDivisionStatusAbandoned: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusAbandoned',
  oxDivisionStatusArchived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusArchived',
  oxDivisionArchived: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionArchived',
  oxDivisionMembersUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMembersUnreadable',
  oxDivisionLoading: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionLoading',
  oxDivisionWorkingCount: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionWorkingCount',
  oxDivisionMore: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMore',
  oxDivisionInfoLabel: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionInfoLabel',
  oxDivisionInfoBody: 'pages.intelligence.portal.dashboard.workLog.hall.oxDivisionInfoBody',
})

export type ZodiacHallProps = Readonly<{
  feed: WorkLogFeedState
  actors: readonly WorkLogActorStatus[]
  activity: WorkLogActivitySnapshot | null
  /** 祖师爷只读值班条（读 channel_dispatch_runs）：今日条数 / 最近时刻 / 失败条数。 */
  duty: Readonly<{ today: number; lastAt: string | null; failed: number }> | null
  detail: WorkLogDetail | null
  timeOf: (iso: string) => string
  /** 今日用量（已格式化，如「41.2 万」）；没数传 null → 显示「—」。 */
  usage?: string | null
  /** 卡片按哪天分组：默认取 occurredAt 的 UTC 日期串；外壳可传读者时区的日期格式。 */
  dateOf?: (iso: string) => string
  resolveText: (key: string, params?: Record<string, string | number>) => string
  onRetry: () => void
  onLoadNewer: () => void
  onLoadEarlier: () => void
  onOpen: (workKey: string) => void
  onClose: () => void
  /**
   * 丑牛带的小弟（分组与组长由 `createOxDivisionMember` 自动带上）。
   * 现在还没有小弟实体：不传就是空组（组容器照常显示，等第一个小弟出现自动归位）。
   */
  divisionMembers?: readonly OxDivisionMember[]
  /**
   * 名单是怎么来的：`loading` 时不画（还没有结论）、`error` 时画「读取失败」——
   * 不许把它画成「还没有小弟」（用户口径：「没有」与「拿不到」必须分开）。
   */
  divisionMembersState?: 'loading' | 'ready' | 'error'
}>

const STALL_MINUTES = 60_000

function statusKey(status: WorkLogListItem['status']): string {
  return `pages.intelligence.portal.dashboard.workLog.status.${status}`
}

function toneOf(status: WorkLogListItem['status']): 'ok' | 'info' | 'muted' | 'warn' | 'bad' {
  if (status === 'succeeded') return 'ok'
  if (status === 'running' || status === 'queued') return 'info'
  if (status === 'failed' || status === 'refused') return 'bad'
  if (status === 'abandoned') return 'warn'
  return 'muted'
}

/** 抽屉里只给读者看「可见且两语都解析得出」的格子（契约里 `visible` + `labelKeys`）。 */
function visibleFieldPairs(detail: WorkLogDetail, resolveText: ZodiacHallProps['resolveText']): readonly Readonly<{ label: string; value: string }>[] {
  const latest = detail.items.at(-1)
  if (latest === undefined) return []
  const declaration = workLogActors.find((actor) => actor.actorKey === latest.actorKey)
  if (declaration === undefined) return []
  const payload = latest.detailRef
  const pairs: Array<Readonly<{ label: string; value: string }>> = []
  for (const field of declaration.payload.fields) {
    if (field.visible !== true || field.labelKeys === undefined) continue
    const raw = (payload as Record<string, unknown>)[field.name]
    if (raw === undefined || raw === null || raw === '') continue
    const labelKey = field.labelKeys[0]
    if (labelKey === undefined) continue
    pairs.push({ label: resolveText(labelKey), value: String(raw) })
  }
  return pairs
}

/** 五档都要有一句读者能看见的词（已放弃 / 已归档不是「待命」，混了就看不出来为什么不再派）。 */
const memberStatusKey = (status: OxDivisionMemberStatus): string =>
  status === 'working' ? HALL_TEXT_KEYS.oxDivisionStatusWorking
    : status === 'done' ? HALL_TEXT_KEYS.oxDivisionStatusDone
      : status === 'abandoned' ? HALL_TEXT_KEYS.oxDivisionStatusAbandoned
        : status === 'archived' ? HALL_TEXT_KEYS.oxDivisionStatusArchived
          : HALL_TEXT_KEYS.oxDivisionStatusIdle

const memberTone = (status: OxDivisionMemberStatus): 'ok' | 'info' | 'muted' | 'warn' =>
  status === 'working' ? 'info' : status === 'done' ? 'ok' : status === 'abandoned' ? 'warn' : 'muted'

export function ZodiacHall(props: ZodiacHallProps): ReactElement {
  const { feed, actors, activity, duty, detail, resolveText } = props
  const t = resolveText
  /**
   * 文案键 + 参数。**参数在这里自己替换一次**：上层的 `resolveText` 只做键解析、不认 `{count}`，
   * 所以「{count} 条记录」曾原样印在界面上（2026-12-11 用户截图）。父层已经替换过也没有关系——
   * 那时文案里没有花括号，这里是无操作。
   */
  const set = (key: string, params?: Record<string, string | number>): string => {
    const raw = t(key, params)
    if (params === undefined) return raw
    return Object.entries(params).reduce((text, [name, value]) => text.split(`{${name}}`).join(String(value)), raw)
  }
  const dayOf = props.dateOf ?? ((iso: string) => iso.slice(0, 10))
  const running = new Set((activity?.items ?? []).map((item) => item.workKey))
  /**
   * 「丑牛事业部」容器（用户 2026-12-10）：丑牛的动作与小弟都在这一组里，外层一条都不留。
   * 默认展开；组里当天空了就一行「今天没有动作」，不铺空态。
   */
  /**
   * 回报维度只认 12 只主人（用户 2026-12-11）：小弟（deputy）干的活记在主人名下，
   * 不单独成卡、不进 12 格；小弟名只留在摘要自由文本、详情执行者一句里。
   * 归并发生在渲染前一处：actorKey 是小弟的 → 换成它的 ownerAgentId。
   */
  const ownerOfActor = (actorKey: string): string => allAgentRoles.find((entry) => entry.agentId === actorKey)?.ownerAgentId ?? actorKey
  const ownedItems = feed.items.map((item) => {
    const owner = ownerOfActor(item.actorKey)
    return owner === item.actorKey ? item : { ...item, actorKey: owner as typeof item.actorKey }
  })
  const split = splitHallRows(ownedItems, props.divisionMembers ?? [])
  const membersState = props.divisionMembersState ?? 'ready'
  const [divisionOpen, setDivisionOpen] = useState(true)
  /** 收起态存本地设置（不进 IPC、不写库）；只改 12 格是否渲染。 */
  const [collapsed, setCollapsed] = useState(() => {
    try { return globalThis.localStorage?.getItem('zodiacHall.collapsed') === '1' } catch { return false }
  })
  const toggleCollapsed = (): void => {
    setCollapsed((previous) => {
      try { globalThis.localStorage?.setItem('zodiacHall.collapsed', previous ? '0' : '1') } catch { /* 本地设置拿不到只影响记忆 */ }
      return !previous
    })
  }
  /** 已归档的默认收起：组里还看得到，但不占「在用」的位置（判据④：折叠灰行，不是删）。 */
  const [archivedOpen, setArchivedOpen] = useState(false)
  const leadRole = agentRoles.find((entry) => entry.agentId === OX_DIVISION_LEAD_AGENT_ID)

  return (
    <section className="zodiac-hall" aria-label={set(HALL_TEXT_KEYS.title)}>
      <header className="zodiac-hall__header">
        <h1 className="zodiac-hall__title">{set(HALL_TEXT_KEYS.title)}</h1>
        <p className="zodiac-hall__subtitle">{set(HALL_TEXT_KEYS.subtitle)}</p>
      </header>

      {collapsed ? null : (
      <div className="zodiac-hall__status" role="list">
        {actors.map((actor) => {
          const declaration = workLogActors.find((entry) => entry.actorKey === actor.actorKey)
          const enabled = declaration?.enabled !== false
          const working = actor.running > 0 || [...running].some((key) => key.startsWith(`run:${actor.actorKey}:`))
          const role = agentRoles.find((entry) => entry.agentId === actor.actorKey)
          return (
            <span key={actor.actorKey} className="zodiac-hall__actor" role="listitem" data-actor={actor.actorKey} data-enabled={enabled ? 'true' : 'false'}>
              <span className="zodiac-hall__actor-avatar" aria-hidden="true">
                {(() => {
                  const src = actorAvatarOf(actor.actorKey)
                  return src === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={src} />
                })()}
              </span>
              {/* 用户 2026-12-11：只显示两字干支，不显示「子鼠 · 市场状态」；名字可缩、药丸在右槽，不许叠。 */}
              <span className="zodiac-hall__actor-name">{role?.zh ?? role?.title?.split(' · ')[0] ?? actor.actorKey}</span>
              {/* 用户 2026-12-11：状态单行不截断——今天只给 HH:MM，不是今天只给 MM-DD（不写「最近」，不塞日期+时间）。 */}
              <span className="zodiac-hall__actor-status">
                {!enabled
                  ? <StatusPill tone="muted" labelKey={HALL_TEXT_KEYS.disabled} resolveText={set} />
                  : working
                    ? <StatusPill tone="warn" labelKey={statusKey('running')} resolveText={set} />
                    : actor.lastOccurredAt === null
                      ? null
                      : <span className="zodiac-hall__actor-time">{actorStatusText(actor.lastOccurredAt, props.timeOf, dayOf)}</span>}
              </span>
            </span>
          )
        })}
      </div>
      )}

      {/* 值班条（v2 稿：两行——左三数，右用量 + 收起）；数字接不上整条不显示，不拼半截字。 */}
      {duty === null ? null : (
        <section className="zodiac-hall__dutybar">
          <p className="zodiac-hall__duty">
            {set(HALL_TEXT_KEYS.duty, {
              today: duty.today,
              last: duty.lastAt === null ? '—' : props.timeOf(duty.lastAt),
              failed: duty.failed
            })}
          </p>
          <div className="zodiac-hall__duty-foot">
            <span className="zodiac-hall__usage">{set(HALL_TEXT_KEYS.usage, { amount: props.usage ?? '—' })}</span>
            <button type="button" className="zodiac-hall__collapse" aria-expanded={!collapsed} onClick={toggleCollapsed}>
              {set(collapsed ? HALL_TEXT_KEYS.expand : HALL_TEXT_KEYS.collapse)}
            </button>
          </div>
        </section>
      )}

      <div className="zodiac-hall__activity" role="list" aria-label={set(HALL_TEXT_KEYS.activityTitle)}>
        {activity === null ? <p className="zodiac-hall__activity-empty">{set(HALL_TEXT_KEYS.activityUnreadable)}</p> : null}
        {activity !== null && activity.items.length === 0 ? <p className="zodiac-hall__activity-empty">{set(HALL_TEXT_KEYS.activityEmpty)}</p> : null}
        {(activity?.items ?? []).map((item) => (
          <span key={item.workKey} className="zodiac-hall__activity-item" role="listitem" data-stalled={item.stalled ? 'true' : 'false'}>
            {item.actorKey}
            {' · '}
            {item.workKey}
            {' · '}
            {item.stalled ? set(HALL_TEXT_KEYS.stalled, { minutes: Math.floor(STALL_MINUTES / 60_000) }) : item.step}
          </span>
        ))}
      </div>

      {feed.pendingNewRecords > 0 || feed.unreadable ? (
        <div className="zodiac-hall__banner" role="status">
          {feed.unreadable
            ? <span>{set(HALL_TEXT_KEYS.unreadable)}</span>
            : <button type="button" className="zodiac-hall__jump" onClick={props.onLoadNewer}>{set(HALL_TEXT_KEYS.newRecords, { count: feed.pendingNewRecords })}</button>}
          {feed.unreadable ? <button type="button" className="zodiac-hall__retry" onClick={props.onRetry}>{set(HALL_TEXT_KEYS.retry)}</button> : null}
        </div>
      ) : null}

      {/*
        「丑牛事业部」是**容器**：组长是丑牛，它的小弟按条目列在组内，丑牛的动作记录也挂在这里。
        外层列表只放别的生肖——用户原话「不要乱七八糟的散落在外面」。
      */}
      <div className="zodiac-hall__division-wrap" data-division="ox">
        <CollapsibleGroup
          maxBodyHeight={null}
          metaText={set(HALL_TEXT_KEYS.records, { count: split.division.items.length })}
          onOpenChange={setDivisionOpen}
          open={divisionOpen}
          resolveText={set}
          titleKey={HALL_TEXT_KEYS.oxDivision}
        >
          <div className="zodiac-hall__division-lead" data-role="lead">
            <span className="zodiac-hall__division-lead-avatar" aria-hidden="true">{leadRole?.emoji ?? ''}</span>
            <span className="zodiac-hall__division-lead-name">{leadRole?.title ?? OX_DIVISION_LEAD_AGENT_ID}</span>
            <span className="zodiac-hall__division-lead-label">{set(HALL_TEXT_KEYS.oxDivisionLead)}</span>
          </div>
          {split.division.items.length === 0
            ? <p className="zodiac-hall__division-empty">{set(HALL_TEXT_KEYS.oxDivisionNoActions)}</p>
            : <ol className="zodiac-hall__division-actions">
              {split.division.items.map((item) => {
                const role = agentRoles.find((entry) => entry.agentId === item.actorKey)
                const avatar = actorAvatarOf(item.actorKey)
                const records = item.recordCount ?? null
                const ruleTrigger = item.ruleTrigger ?? null
                const reconciled = typeof item.detailRef.reconciled === 'boolean' && item.detailRef.reconciled
                return (
                  <li key={item.workKey} data-actor={item.actorKey}>
                    <button type="button" className="zodiac-hall__row zodiac-hall__card" aria-label={set(HALL_TEXT_KEYS.openDetail)} aria-expanded={detail?.workKey === item.workKey ? true : false} onClick={() => props.onOpen(item.workKey)}>
                      <span className="zodiac-hall__card-head">
                        <span className="zodiac-hall__card-avatar" aria-hidden="true">{avatar === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={avatar} />}</span>
                        <span className="zodiac-hall__card-who">{role?.title ?? item.actorKey}</span>
                        <span className="zodiac-hall__card-time">{props.timeOf(item.occurredAt)}</span>
                        <StatusPill tone={toneOf(item.status)} labelKey={statusKey(item.status)} resolveText={set} />
                      </span>
                      <span className="zodiac-hall__card-summary">{set(item.titleKey, item.titleParams as Record<string, string | number>)}</span>
                      {records === null && !reconciled && ruleTrigger === null ? null : (
                        <span className="zodiac-hall__card-foot">
                          {records === null ? null : set(HALL_TEXT_KEYS.records, { count: records })}
                          {ruleTrigger === null ? null : set(HALL_TEXT_KEYS.ruleTrigger, { rule: ruleTrigger })}
                          {reconciled ? <span className="zodiac-hall__row-reconciled">{set(HALL_TEXT_KEYS.reconciled)}</span> : null}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ol>}
          {membersState === 'error'
            ? <p className="zodiac-hall__division-empty" data-members-state="unreadable">{set(HALL_TEXT_KEYS.oxDivisionMembersUnreadable)}</p>
            : membersState === 'loading'
              ? null
              : split.division.members.length === 0
                ? <p className="zodiac-hall__division-empty">{set(HALL_TEXT_KEYS.oxDivisionNoMembers)}</p>
                : <ol className="zodiac-hall__members">
                {split.division.members.map((member) => (
                  <li key={member.memberId} className="zodiac-hall__member" data-member={member.memberId} data-status={member.status}>
                    <span className="zodiac-hall__member-name">{member.name}</span>
                    <span className="zodiac-hall__member-duty">{member.duty}</span>
                    <StatusPill tone={memberTone(member.status)} labelKey={memberStatusKey(member.status)} resolveText={set} />
                    {member.lastActionAt === undefined ? null : (
                      <span className="zodiac-hall__member-last">
                        {set(HALL_TEXT_KEYS.oxDivisionLastAction)} · {props.timeOf(member.lastActionAt)}
                        {member.lastActionKey === undefined ? '' : ` · ${set(member.lastActionKey, member.lastActionParams)}`}
                      </span>
                    )}
                  </li>
                ))}
                </ol>}
          {/*
            已归档区（用户 2026-12-10 判据④）：30 天没动作的小弟收进这个折叠区，灰行显示、**不删**。
            默认收起；没有归档的整块不渲染（不铺空态）。
          */}
          {membersState !== 'ready' || split.division.archivedMembers.length === 0 ? null : (
            <div className="zodiac-hall__division-archived" data-archived="ox">
              <CollapsibleGroup
                maxBodyHeight={null}
                metaText={set(HALL_TEXT_KEYS.records, { count: split.division.archivedMembers.length })}
                onOpenChange={setArchivedOpen}
                open={archivedOpen}
                resolveText={set}
                titleKey={HALL_TEXT_KEYS.oxDivisionArchived}
              >
                <ol className="zodiac-hall__members">
                  {split.division.archivedMembers.map((member) => (
                    <li key={member.memberId} className="zodiac-hall__member zodiac-hall__member--archived"
                      data-member={member.memberId} data-status={member.status}>
                      <span className="zodiac-hall__member-name">{member.name}</span>
                      <span className="zodiac-hall__member-duty">{member.duty}</span>
                      <StatusPill tone={memberTone(member.status)} labelKey={memberStatusKey(member.status)} resolveText={set} />
                      {member.lastActionAt === undefined ? null : (
                        <span className="zodiac-hall__member-last">
                          {set(HALL_TEXT_KEYS.oxDivisionLastAction)} · {props.timeOf(member.lastActionAt)}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </CollapsibleGroup>
            </div>
          )}
        </CollapsibleGroup>
      </div>

      {feed.items.length === 0 ? (
        feed.status === 'error'
          ? <StateView
            state="error"
            reasonCode="unreadable"
            action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: props.onRetry }}
          />
          : feed.status === 'ready'
            ? <StateView state="empty" reasonCode="not-yet" />
            : <StateView state="loading" />
      ) : split.outer.length === 0 ? null : (
        (() => {
          const dateOf = props.dateOf ?? ((iso: string) => iso.slice(0, 10))
          const groups: Array<{ day: string; items: Array<(typeof split.outer)[number]> }> = []
          for (const item of split.outer) {
            const day = dateOf(item.occurredAt)
            const group = groups.find((entry) => entry.day === day)
            if (group === undefined) groups.push({ day, items: [item] })
            else group.items.push(item)
          }
          return groups.map((group) => (
            <section key={group.day} className="zodiac-hall__day">
              <p className="zodiac-hall__day-title">{group.day}</p>
              <ol className="zodiac-hall__list">
                {group.items.map((item) => {
                  const role = agentRoles.find((entry) => entry.agentId === item.actorKey)
                  const avatar = actorAvatarOf(item.actorKey)
                  const records = item.recordCount ?? null
                const ruleTrigger = item.ruleTrigger ?? null
                  const reconciled = typeof item.detailRef.reconciled === 'boolean' && item.detailRef.reconciled
                  return (
                    <li key={item.workKey} data-actor={item.actorKey}>
                      <button type="button" className="zodiac-hall__row zodiac-hall__card" aria-label={set(HALL_TEXT_KEYS.openDetail)} aria-expanded={detail?.workKey === item.workKey ? true : false} onClick={() => props.onOpen(item.workKey)}>
                        <span className="zodiac-hall__card-head">
                          <span className="zodiac-hall__card-avatar" aria-hidden="true">{avatar === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={avatar} />}</span>
                          <span className="zodiac-hall__card-who">{role?.title ?? item.actorKey}</span>
                          <span className="zodiac-hall__card-time">{props.timeOf(item.occurredAt)}</span>
                          <StatusPill tone={toneOf(item.status)} labelKey={statusKey(item.status)} resolveText={set} />
                        </span>
                        <span className="zodiac-hall__card-summary">{set(item.titleKey, item.titleParams as Record<string, string | number>)}</span>
                        {records === null && !reconciled && ruleTrigger === null ? null : (
                          <span className="zodiac-hall__card-foot">
                            {records === null ? null : set(HALL_TEXT_KEYS.records, { count: records })}
                            {ruleTrigger === null ? null : set(HALL_TEXT_KEYS.ruleTrigger, { rule: ruleTrigger })}
                            {reconciled ? <span className="zodiac-hall__row-reconciled">{set(HALL_TEXT_KEYS.reconciled)}</span> : null}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </section>
          ))
        })()
      )}

      {feed.status === 'error' ? (
        <button type="button" className="zodiac-hall__retry" onClick={props.onRetry}>{set(HALL_TEXT_KEYS.retry)}</button>
      ) : null}
      {feed.items.length > 0 ? (
        <button type="button" className="zodiac-hall__earlier" onClick={props.onLoadEarlier}>{set(HALL_TEXT_KEYS.loadEarlier)}</button>
      ) : null}

      {detail === null ? null : (
        <aside className="zodiac-hall__drawer" aria-label={set(HALL_TEXT_KEYS.title)}>
          <div className="zodiac-hall__drawer-head">
            <span>{detail.workKey}</span>
            <IconButton ariaLabelKey={HALL_TEXT_KEYS.close} resolveText={set} icon={X} size="sm" onSelect={props.onClose} />
          </div>
          {detail.bodyState !== 'ok' ? <p className="zodiac-hall__drawer-body-state">{detail.bodyState}</p> : null}
          <ol className="zodiac-hall__versions">
            {[...detail.items].reverse().map((item) => (
              <li key={item.seq}>
                <StatusPill tone={toneOf(item.status)} labelKey={statusKey(item.status)} resolveText={set} />
                <span>{props.timeOf(item.occurredAt)}</span>
              </li>
            ))}
          </ol>
          {detail.body === undefined ? null : (
            <p className="zodiac-hall__drawer-body">{detail.body.text}</p>
          )}
          <dl className="zodiac-hall__fields">
            {visibleFieldPairs(detail, set).map((pair) => (
              <div key={pair.label}>
                <dt>{pair.label}</dt>
                <dd>{pair.value}</dd>
              </div>
            ))}
          </dl>
        </aside>
      )}
    </section>
  )
}
