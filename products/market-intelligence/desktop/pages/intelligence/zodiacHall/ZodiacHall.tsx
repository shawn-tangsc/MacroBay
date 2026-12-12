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
import { compareByOccurrence } from '../../../features/zodiac-hall/workLogFeed'
import { workLogActors } from '../../../../contracts/workLogActors'
import { zodiacActorKeys } from '../../../../contracts/workLog'
import { agentRoles, allAgentRoles } from '../../../../contracts/agentRoles'
import { OX_DIVISION_LEAD_AGENT_ID, type OxDivisionMember, type OxDivisionMemberStatus } from '../../../../contracts/oxDivision'
import { actorAvatarOf } from './avatars'
import { broadcastSummaryLineOf, cardHeadAndSubjectOf, isHallItemReportable, latestPerWorkKey } from './zodiacHallCardLines'
import { HallUsageDetail, HallUsageLine } from './zodiacHallUsage'
import { WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE } from '../../../../service/intelligence/store/workLogFacts'
import { detailKindOf, registerZodiacHallDetailContent, resolveZodiacHallDetailContent } from './zodiacHallDetailRegistry'
import { actorRingStyleOf } from './zodiacHallActorColors'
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
  filterOnly: 'pages.intelligence.portal.dashboard.workLog.hall.filterOnly',

  detailNoContent: 'pages.intelligence.portal.dashboard.workLog.hall.detailNoContent',
  bodyExpired: 'pages.intelligence.portal.dashboard.workLog.hall.bodyExpired',
  bodyUnknown: 'pages.intelligence.portal.dashboard.workLog.hall.bodyUnknown',
  bodyUnsupported: 'pages.intelligence.portal.dashboard.workLog.hall.bodyUnsupported',
  dutyUnreadable: 'pages.intelligence.portal.dashboard.workLog.hall.dutyUnreadable',
  collapsedSummary: 'pages.intelligence.portal.dashboard.workLog.hall.collapsedSummary',
  ruleTrigger: 'pages.intelligence.portal.dashboard.workLog.hall.ruleTrigger',
  collapse: 'pages.intelligence.portal.dashboard.workLog.hall.collapse',
  expand: 'pages.intelligence.portal.dashboard.workLog.hall.expand',
  duty: 'pages.intelligence.portal.dashboard.workLog.hall.duty',
  objectMissing: 'pages.intelligence.portal.dashboard.workLog.hall.objectMissing',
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

/**
 * 详情外壳（用户 2026-12-11）：一套壳共用——身份头（干支 · 模块 / 药丸 / 时刻）→ 状态链 → 正文 →
 * **内容槽** → 出处。壳里不出现任何具体模块的字段名；内容槽按 detailKindOf 分派，缺注册就空态。
 */
function ZodiacHallDetailShell(input: Readonly<{
  detail: WorkLogDetail
  resolveText: ZodiacHallProps['resolveText']
  timeOf: (iso: string) => string
  onClose: () => void
}>): ReactElement {
  const set = input.resolveText
  const detail = input.detail
  const kind = detailKindOf(detail)
  const content = resolveZodiacHallDetailContent(kind)
  const latest = detail.items[detail.items.length - 1]
  const role = agentRoles.find((entry) => entry.agentId === detail.items[0]?.actorKey)
  const bodySentence = detail.body === undefined
    ? (detail.bodyState === 'expired' ? set(HALL_TEXT_KEYS.bodyExpired)
      : detail.bodyState === 'unknown' ? set(HALL_TEXT_KEYS.bodyUnknown)
        : set(HALL_TEXT_KEYS.bodyUnsupported))
    : (isInternalIdentifier(detail.body.text) ? '' : detail.body.text)
  return (
    <aside className="zodiac-hall__drawer" aria-label={set(HALL_TEXT_KEYS.title)}>
      <div className="zodiac-hall__drawer-head">
        <span>{role?.title ?? detail.items[0]?.actorKey ?? detail.workKey}</span>
        {latest === undefined ? null : <StatusPill labelKey={statusKey(latest.status)} resolveText={set} tone={toneOf(latest.status)} />}
        <span>{latest === undefined ? '' : input.timeOf(latest.occurredAt)}</span>
        <IconButton ariaLabelKey={HALL_TEXT_KEYS.close} resolveText={set} icon={X} size="sm" onSelect={input.onClose} />
      </div>
      <ol className="zodiac-hall__versions">
        {[...detail.items].reverse().map((item) => (
          <li key={item.seq}>
            <StatusPill labelKey={statusKey(item.status)} resolveText={set} tone={toneOf(item.status)} />
            <span>{input.timeOf(item.occurredAt)}</span>
          </li>
        ))}
      </ol>
      <HallUsageDetail resolveText={set} tokens={latest?.tokens} />
      <p className="zodiac-hall__drawer-body">{bodySentence}</p>
      {content === undefined
        ? <p className="zodiac-hall__fields-empty">{set(HALL_TEXT_KEYS.detailNoContent)}</p>
        : content(detail, set)}
      <p className="zodiac-hall__drawer-source">{detail.workKey}{latest === undefined ? '' : ` · #${String(latest.seq)}`}</p>
    </aside>
  )
}

/**
 * 默认的「记录内容」实现：mi_work_log 的 `payload.fields`（visible + 两语可解析）。
 * 按 12 个 actorKey 各自注册同一份实现——它读的是 workLogActors 里的字段定义，不在壳里硬编任何模块字段。
 * 其它任务类型各自注册自己的渲染器；没有注册就显示空态。
 */
for (const actorKey of zodiacActorKeys) {
  registerZodiacHallDetailContent(actorKey, (detail, resolveText) => (
    <dl className="zodiac-hall__fields">
      {visibleFieldPairs(detail, resolveText).map((pair) => (
        <div key={pair.label}>
          <dt>{pair.label}</dt>
          <dd>{pair.value}</dd>
        </div>
      ))}
    </dl>
  ))
}

/** 内部标识（work_key / 规则码）：读者做不了任何事——列表与正文不显示；详情「出处」只给 workKey。 */
function isInternalIdentifier(text: string): boolean {
  const value = text.trim()
  return /^(broadcast|askbot|run|trigger|briefing):/u.test(value)
    || /^signal\.[a-z0-9.-]+$/iu.test(value)
    || /^[a-z0-9_-]+(\.[a-z0-9_-]+){2,}$/iu.test(value)
    || value.includes('· #')
}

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
  /** 12 格可点筛选：null=全部；点同一格取消、点另一格切换（用户 2026-12-11）。 */
  const [selectedActor, setSelectedActor] = useState<string | null>(null)
  const ownedItemsAll = feed.items.map((item) => {
    const owner = ownerOfActor(item.actorKey)
    return owner === item.actorKey ? item : { ...item, actorKey: owner as typeof item.actorKey }
  })
  // 渲染顺序**在这里定死一次**：发生时刻倒序（同刻按 seq 倒序）。进料的顺序不作数——
  // 2026-12-11 真机两次都是「列表没倒序」，一次是读口折叠后重排、一次是补记行 seq 与时刻不一致；
  // 排序放在渲染前最后一步，折叠（同 workKey 只留最新 revision）已经在进料侧做完，不影响顺序。
  // 渲染前两步（用户 2026-12-12）：同一 workKey 只留 seq 最大的一行；没对象也没摘要的空汇报不进列表。
  const ownedItems = latestPerWorkKey(
    (selectedActor === null ? ownedItemsAll : ownedItemsAll.filter((item) => item.actorKey === selectedActor)).slice().sort(compareByOccurrence)
  ).filter((item) => isHallItemReportable({
    item, resolve: set, roleTitle: agentRoles.find((entry) => entry.agentId === item.actorKey)?.title
  }))

  const membersState = props.divisionMembersState ?? 'ready'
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
            <button
            key={actor.actorKey}
            type="button"
            className={`zodiac-hall__actor${selectedActor === actor.actorKey ? ' zodiac-hall__actor--selected' : ''}`}
            data-actor={actor.actorKey}
            data-enabled={enabled ? 'true' : 'false'}
            role="listitem"
            aria-pressed={selectedActor === actor.actorKey}
            aria-label={role?.zh ?? role?.title ?? actor.actorKey}
            onClick={() => setSelectedActor((previous) => previous === actor.actorKey ? null : actor.actorKey)}
          >
            <span className="zodiac-hall__actor-avatar" aria-hidden="true" style={actorRingStyleOf({ actorKey: actor.actorKey, enabled: role?.enabled !== false })}>
              {(() => {
                const src = actorAvatarOf(actor.actorKey)
                return src === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={src} />
              })()}
            </span>
            <span className="zodiac-hall__actor-name">{role?.zh ?? role?.title?.split(' · ')[0] ?? actor.actorKey}</span>
            <span className="zodiac-hall__actor-status">
              {!enabled
                ? <StatusPill tone="muted" labelKey={HALL_TEXT_KEYS.disabled} resolveText={set} />
                : working
                  ? <StatusPill tone="warn" labelKey={statusKey('running')} resolveText={set} />
                  : actor.lastOccurredAt === null
                    ? null
                    : <span className="zodiac-hall__actor-time">{actorStatusText(actor.lastOccurredAt, props.timeOf, dayOf)}</span>}
            </span>
            </button>
          )
        })}
      </div>
      )}

      {/* 值班条（v2 稿：两行——左三数，右用量 + 收起）；数字接不上整条不显示，不拼半截字。 */}
      {collapsed ? (
        // 收起态（v2 稿）：只留一行，三个数一个不少，没数写「—」；右边「展开」。
        <section className="zodiac-hall__dutybar zodiac-hall__dutybar--collapsed">
          <p className="zodiac-hall__duty">
            {set(HALL_TEXT_KEYS.collapsedSummary, {
              today: duty === null ? '—' : duty.today,
              running: actors.filter((actor) => actor.running > 0).length,
              usage: props.usage ?? '—'
            })}
          </p>
          <button type="button" className="zodiac-hall__collapse" aria-expanded={false} onClick={toggleCollapsed}>
            {set(HALL_TEXT_KEYS.expand)}
          </button>
        </section>
      ) : (
        <section className="zodiac-hall__dutybar">
          {/* ② duty 一行：读不到时不拼半截字，给兜底句 + 重试。 */}
          <p className="zodiac-hall__duty">
            {duty === null
              ? <>{set(HALL_TEXT_KEYS.dutyUnreadable)}{' '}<button type="button" className="zodiac-hall__retry" onClick={props.onRetry}>{set(HALL_TEXT_KEYS.retry)}</button></>
              : set(HALL_TEXT_KEYS.duty, {
                today: duty.today,
                last: duty.lastAt === null ? '—' : props.timeOf(duty.lastAt),
                failed: duty.failed
              })}
          </p>
          {/* ③ usage 一行：今日用量 + 右侧收起。 */}
          <div className="zodiac-hall__duty-foot">
            <span className="zodiac-hall__usage">{set(HALL_TEXT_KEYS.usage, { amount: props.usage ?? '—' })}</span>
            <button type="button" className="zodiac-hall__collapse" aria-expanded={true} onClick={toggleCollapsed}>
              {set(HALL_TEXT_KEYS.collapse)}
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

      {selectedActor === null ? null : (
        <p className="zodiac-hall__filter-hint">{set(HALL_TEXT_KEYS.filterOnly, { name: agentRoles.find((entry) => entry.agentId === selectedActor)?.zh ?? selectedActor })}</p>
      )}
      {detail === null ? null : <ZodiacHallDetailShell detail={detail} onClose={props.onClose} resolveText={set} timeOf={props.timeOf} />}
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
      ) : ownedItems.length === 0 ? null : (
        (() => {
          const dateOf = props.dateOf ?? ((iso: string) => iso.slice(0, 10))
          const groups: Array<{ day: string; items: Array<(typeof ownedItems)[number]> }> = []
          for (const item of ownedItems) {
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
                const rawRuleTrigger = item.ruleTrigger ?? null
                const ruleTrigger = rawRuleTrigger !== null && !isInternalIdentifier(rawRuleTrigger) ? rawRuleTrigger : null
                  const reconciled = typeof item.detailRef.reconciled === 'boolean' && item.detailRef.reconciled
                  /** 播报行的数据行（期次 · 发布日 · 摘要）；非播报行或没有摘要时 null。 */
                  const broadcastLine = broadcastSummaryLineOf(item)
                  // 动作与句式的词表都在 i18n 一处；拼接在 zodiacHallCardLines（组件已到 500 行上限）。
                  const { head: cardHead, subject: cardSubject } = cardHeadAndSubjectOf({
                    actorKey: item.actorKey, roleTitle: role?.title ?? item.actorKey,
                    titleParams: item.titleParams as Record<string, unknown> | undefined,
                    resolve: set, unavailable: [WORK_LOG_OBJECT_UNAVAILABLE, WORK_LOG_SUMMARY_UNAVAILABLE]
                  })
                  return (
                    <li key={item.workKey} data-actor={item.actorKey}>
                      <button type="button" className="zodiac-hall__row zodiac-hall__card" aria-label={set(HALL_TEXT_KEYS.openDetail)} aria-expanded={detail?.workKey === item.workKey ? true : false} onClick={() => props.onOpen(item.workKey)}>
                        <span className="zodiac-hall__card-head">
                          <span className="zodiac-hall__card-avatar" aria-hidden="true" style={actorRingStyleOf({ actorKey: item.actorKey, enabled: role?.enabled !== false })}>{avatar === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={avatar} />}</span>
                          <span className="zodiac-hall__card-who">{cardHead}</span>
                          <span className="zodiac-hall__card-time">{props.timeOf(item.occurredAt)}</span>
                          <HallUsageLine resolveText={set} tokens={item.tokens} />
                          <StatusPill tone={toneOf(item.status)} labelKey={statusKey(item.status)} resolveText={set} />
                        </span>
                        {cardSubject === ''
                          ? null
                          : <span className="zodiac-hall__card-title">{cardSubject}</span>}
                        {/*
                          第二行：播报行走**数据行**（期次 · 发布日 · 摘要，Chief 2026-12-11）——
                          缺摘要整行不渲染，摘要已经在这一行里，就不再画普通摘要行（否则同一句两遍）。
                          其余行只显示写侧给的**真摘要**（payload.summary）：缺席 / 空串整行不渲染，
                          不留空槽；截断交给 CSS 的两行 clamp，`pre-line` 保留写侧换行。
                        */}
                        {broadcastLine !== null
                          ? <span className="zodiac-hall__card-broadcast">{broadcastLine}</span>
                          : item.summary === undefined || item.summary.trim() === ''
                            ? null
                            : <span className="zodiac-hall__card-note">{item.summary.trim()}</span>}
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

    </section>
  )
}
