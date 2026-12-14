import { useState, type ReactElement } from 'react'
import { X } from 'lucide-react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { IconButton } from '@platform/ui/components/icon-button'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import type { WorkLogActivitySnapshot } from '../../../../service/intelligence/store/workLogActivity'
import type { WorkLogActorStatus } from '../../../../contracts/workLog'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'
import type { WorkLogFeedState } from '../../../features/zodiac-hall/workLogFeed'
import { compareByOccurrence } from '../../../features/zodiac-hall/workLogFeed'
import { workLogActors } from '../../../../contracts/workLogActors'
import { agentRoles, allAgentRoles } from '../../../../contracts/agentRoles'
import { OX_DIVISION_LEAD_AGENT_ID, type OxDivisionMember, type OxDivisionMemberStatus } from '../../../../contracts/oxDivision'
import { actorAvatarOf } from './avatars'
import type { PostRunSource } from '../../../../contracts/postRunSource'
import { activityLineOf, latestPerWorkKey } from './zodiacHallCardLines'
import { ZodiacHallCard } from './ZodiacHallCard'
import { HALL_TEXT_KEYS, statusKey } from './zodiacHallText'
import './zodiacHallDetailDefaults'
// 业务线自己的详情注册排在默认实现之后（注册表后写覆盖先写）。
import './zodiacHallDetailModules'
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

/** 文案键与状态词搬到 `zodiacHallText`（殿卡片与详情抽屉共用一份）；这里保留转出，老调用方不用改。 */
export { HALL_TEXT_KEYS, statusKey, toneOf } from './zodiacHallText'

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
  /**
   * 还有没有更早的一页（读口 hasMore）。`false` 就不画「加载更早」——到底了不该再给一个点了没反应的按钮。
   * 不传按「有」处理（既有夹具与嵌入方不用改）。
   */
  hasMore?: boolean
  /** 正在取更早那一页：按钮禁用，防重复点。 */
  loadingEarlier?: boolean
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
  /**
   * 这一单的账（帖库里的 post＋attempts）。殿列表**结论以账为准**，与抽屉同一个投影；
   * 拿不到（undefined）就退回工作记录。
   */
  accountOf?: (workKey: string) => PostRunSource | null | undefined
}>

const STALL_MINUTES = 60_000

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
  /** 12 格可点筛选：null=全部；点同一格取消、点另一格切换（用户 2026-12-11）。 */
  const [selectedActor, setSelectedActor] = useState<string | null>(null)
  const ownedItemsAll = feed.items.map((item) => {
    const owner = ownerOfActor(item.actorKey)
    return owner === item.actorKey ? item : { ...item, actorKey: owner as typeof item.actorKey }
  })
  // 渲染顺序**在这里定死一次**：发生时刻倒序（同刻按 seq 倒序）。进料的顺序不作数——
  // 2026-12-11 真机两次都是「列表没倒序」，一次是读口折叠后重排、一次是补记行 seq 与时刻不一致；
  // 排序放在渲染前最后一步，折叠（同 workKey 只留最新 revision）已经在进料侧做完，不影响顺序。
  // 渲染前两步（用户 2026-12-12）：同一 workKey 只留 seq 最大的一行。
  // 「可汇报」过滤已在读口做（用户 2026-12-14）：这里不再二次筛——否则「读口给 10 条、殿筛到 3 条」，
  // 首屏又变成看着像「只有当天」。判据只有一份，见 `workLogListFilter`。
  const ownedItems = latestPerWorkKey(
    (selectedActor === null ? ownedItemsAll : ownedItemsAll.filter((item) => item.actorKey === selectedActor)).slice().sort(compareByOccurrence)
  )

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

      {/* 这一排是 **12 颗可切换按钮**，不是列表项：`role="listitem"` 会盖掉 button 语义，
          `aria-label` 又会盖掉可见的「未启用／时刻」。名字交给可见文字自承（干支名 + 状态），
          内部键（`zodiac-rat`）不许上屏，缺名用中性词（界面设计 2026-12-15 必修①）。 */}
      {collapsed ? null : (
      <div className="zodiac-hall__status">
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
            aria-pressed={selectedActor === actor.actorKey}
            onClick={() => setSelectedActor((previous) => previous === actor.actorKey ? null : actor.actorKey)}
          >
            <span className="zodiac-hall__actor-avatar" aria-hidden="true" style={actorRingStyleOf({ actorKey: actor.actorKey, enabled: role?.enabled !== false })}>
              {(() => {
                const src = actorAvatarOf(actor.actorKey)
                return src === undefined ? (role?.emoji ?? '') : <img alt="" className="zodiac-hall__actor-avatar-img" src={src} />
              })()}
            </span>
            <span className="zodiac-hall__actor-name">{role?.zh ?? role?.title?.split(' · ')[0] ?? set(HALL_TEXT_KEYS.actorUnknown)}</span>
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
            {activityLineOf({
              actorKey: item.actorKey,
              roleTitle: agentRoles.find((entry) => entry.agentId === item.actorKey)?.title ?? '',
              step: item.step,
              stalled: item.stalled,
              stalledText: set(HALL_TEXT_KEYS.stalled, { minutes: Math.floor(STALL_MINUTES / 60_000) }),
              resolve: set
            })}
          </span>
        ))}
      </div>

      {/* 游标失效一次一条：中间那段被保留期删了，整表重载完说一句「记录已清理」。
          不画这一态，读者只会看到列表先清空——「拿不到」被静默成「没有」（设计 §7.2 第 4 条）。 */}
      {feed.cursorReset ? (
        <div className="zodiac-hall__banner zodiac-hall__banner--caution" role="status">
          <span>{set(HALL_TEXT_KEYS.cursorReset)}</span>
        </div>
      ) : null}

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
                {group.items.map((item) => (
                  <ZodiacHallCard
                    key={item.workKey}
                    item={item}
                    account={props.accountOf?.(item.workKey)}
                    set={set}
                    timeOf={props.timeOf}
                    detail={detail}
                    onOpen={props.onOpen}
                  />
                ))}
              </ol>
            </section>
          ))
        })()
      )}

      {feed.status === 'error' ? (
        <button type="button" className="zodiac-hall__retry" onClick={props.onRetry}>{set(HALL_TEXT_KEYS.retry)}</button>
      ) : null}
      {feed.items.length > 0 && props.hasMore !== false ? (
        <button
          type="button"
          className="zodiac-hall__earlier"
          onClick={props.onLoadEarlier}
          disabled={props.loadingEarlier === true}
        >{set(HALL_TEXT_KEYS.loadEarlier)}</button>
      ) : null}

    </section>
  )
}
