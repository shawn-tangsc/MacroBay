/**
 * 壳层殿（B2b，迁自产品 ZodiacHall）：纯视图，状态与动作都由调用方给。
 *
 * 口径（架构师 2026-12-17 裁定）：
 *  - 只画主代理人一格：`actors` = 名册 `role:'lead'`（灰着的角色仍占格）；
 *  - 小弟/写手不占格：卡片按 `leadOf` 归并到所属主代理人那一格，但**行内写真实执行者**；
 *  - **丑牛事业部整组不画**（小弟不进殿的显示、不按 owner 分组）；
 *  - 静态家具文案走壳 `platformText.agentHall`（`copy`），数据键走产品 `resolveText`；
 *  - 结论读行的 `statusChip` / `statusConflict`。
 */
import { useState, type ReactElement } from 'react'

import { STATE_VIEW_ACTION_KEYS, StateView, resolveStateViewText } from '@platform/ui/components/state'
import { StatusPill } from '@platform/ui/components/status-pill'
import { ContextMenu, type MenuItem } from '@platform/ui/components/menu'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { WorkLogActivitySnapshot } from '@platform/agent-hall/read/workLogActivity'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { hallSurfaceEntryOf, type HallSurfaceDeclaration } from '@platform/agent-hall/contracts/surfaces'
import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'

import type { AgentHallFeedState } from './agentHallFeed'
import { compareByOccurrence } from './agentHallFeed'
import { activityLineOf, latestPerWorkKey } from './cardLines'
import { actorRingStyleOf } from './actorColors'
import { actorColorNameOf, actorTitleOf, type HallActor, type HallDeclarations, type HallRoster } from './roster'
import { platformText } from '../../i18n/platformText'
import { fillHallParams, platformHallResolveText, resolveHallKey, type HallCopy } from './text'
import { AgentHallCard } from './AgentHallCard'

const STALL_MINUTES = 60_000
const COLLAPSED_KEY = 'agentHall.collapsed'

export type HallActorCell = HallActor &
  Readonly<{ running: number; todayCount: number; lastOccurredAt: string | null }>

export function actorStatusText(iso: string, timeOf: (iso: string) => string, dayOf: (iso: string) => string): string {
  const day = dayOf(iso)
  return day === dayOf(new Date().toISOString()) ? timeOf(iso) : day.slice(5)
}

export type AgentHallProps = Readonly<{
  feed: AgentHallFeedState
  actors: readonly HallActorCell[]
  activity: WorkLogActivitySnapshot | null
  duty: Readonly<{ today: number; lastAt: string | null; failed: number }> | null
  detail: WorkLogDetail | null
  roster: HallRoster
  declarations: HallDeclarations
  language: AppLanguage
  copy: HallCopy
  resolveText: (key: string, params?: Record<string, string | number>) => string
  timeOf: (iso: string) => string
  dayOf: (iso: string) => string
  usage?: string | null
  onRetry: () => void
  onLoadNewer: () => void
  onLoadEarlier: () => void
  hasMore?: boolean
  loadingEarlier?: boolean
  onOpen: (workKey: string) => void
  /** C7-1：头像入口 open/choose 选中的 surface；trigger 用于关闭后回焦。 */
  onOpenSurface?: (surface: HallSurfaceDeclaration, trigger?: HTMLElement | null) => void
  /** 小弟 → 所属主代理人；主代理人与固定角色返回 undefined（退回原键）。 */
  leadOf: (actorKey: string) => string | undefined
}>

const STEP_WORD_KEYS = ['queued', 'preparing', 'analyzing', 'persisting', 'notifying', 'recovering'] as const

export function AgentHall(props: AgentHallProps): ReactElement {
  const { feed, actors, activity, duty, detail, roster, declarations, language, copy, resolveText: baseResolveText, timeOf, dayOf, leadOf } = props
  const resolveText = platformHallResolveText(language, baseResolveText)
  /** 归并到主代理人：小弟写的行在所属 lead 那一格；卡片仍拿原始 item（行内真实执行者）。 */
  const ownerOf = (actorKey: string): string => leadOf(actorKey) ?? actorKey
  const [selectedActor, setSelectedActor] = useState<string | null>(null)
  const [surfaceMenu, setSurfaceMenu] = useState<Readonly<{
    anchor: { x: number; y: number }
    surfaces: readonly HallSurfaceDeclaration[]
    trigger: HTMLElement | null
  }> | null>(null)
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })
  const toggleCollapsed = (): void => {
    setCollapsed((previous) => {
      try {
        globalThis.localStorage?.setItem(COLLAPSED_KEY, previous ? '0' : '1')
      } catch {
        /* 本地设置拿不到只影响记忆 */
      }
      return !previous
    })
  }
  const stepWord = (step: string): string => {
    const table: Record<string, string> = {
      queued: copy.stepQueued,
      preparing: copy.stepPreparing,
      analyzing: copy.stepAnalyzing,
      persisting: copy.stepPersisting,
      notifying: copy.stepNotifying,
      recovering: copy.stepRecovering
    }
    return STEP_WORD_KEYS.includes(step as (typeof STEP_WORD_KEYS)[number]) ? (table[step] ?? '') : ''
  }
  const ownedItems = latestPerWorkKey(
    feed.items
      .filter((item) => selectedActor === null || ownerOf(item.actorKey) === selectedActor)
      .slice()
      .sort(compareByOccurrence)
  )
  const inCardError = feed.status === 'error' && (
    feed.items.length === 0
    || (ownedItems.length === 0
      && actors.find((actor) => actor.actorKey === selectedActor)?.enabled !== false
      && feed.unreadable)
  )
  const feedRetryLabel = resolveStateViewText(language, STATE_VIEW_ACTION_KEYS.retry)

  const set = (text: string, params?: Record<string, string | number>): string => fillHallParams(text, params)

  return (
    <>
    <section className="agent-hall" aria-label={copy.title} data-agent-hall="root">
      <header className="agent-hall__header">
        <h1 className="agent-hall__title">{copy.title}</h1>
        <p className="agent-hall__subtitle">{copy.subtitle}</p>
      </header>

      {collapsed ? null : (
        <div className="agent-hall__status">
          {actors.map((actor) => {
            const working = actor.running > 0
            const avatar = agentAvatarUrlOf(actor.actorKey)
            const surfaceEntry = hallSurfaceEntryOf(actor.capabilityId)
            return (
              <button
                key={actor.actorKey}
                type="button"
                className={`agent-hall__actor${selectedActor === actor.actorKey ? ' agent-hall__actor--selected' : ''}`}
                data-actor={actor.actorKey}
                data-enabled={actor.enabled ? 'true' : 'false'}
                data-surface-state={surfaceEntry.state}
                aria-haspopup={surfaceEntry.state === 'open' ? 'dialog' : surfaceEntry.state === 'choose' ? 'menu' : undefined}
                aria-pressed={surfaceEntry.state === 'detail-only' ? selectedActor === actor.actorKey : undefined}
                onClick={(event) => {
                  if (surfaceEntry.state === 'open') {
                    setSurfaceMenu(null)
                    props.onOpenSurface?.(surfaceEntry.surface, event.currentTarget)
                  } else if (surfaceEntry.state === 'choose') {
                    const rect = event.currentTarget.getBoundingClientRect()
                    setSurfaceMenu({
                      anchor: { x: rect.left, y: rect.bottom },
                      surfaces: surfaceEntry.surfaces,
                      trigger: event.currentTarget
                    })
                  } else {
                    setSurfaceMenu(null)
                    // detail-only 保持旧行为：点一下切换筛选；open/choose 只开入口，不改变列表。
                    setSelectedActor((previous) => (previous === actor.actorKey ? null : actor.actorKey))
                  }
                }}
              >
                <span
                  className="agent-hall__actor-avatar"
                  aria-hidden="true"
                  style={actorRingStyleOf({ color: actor.color, enabled: actor.enabled })}
                >
                  {avatar === undefined ? actor.shortTitle.slice(0, 1) : <img alt="" className="agent-hall__actor-avatar-img" src={avatar} />}
                </span>
                <span className="agent-hall__actor-name">{actor.shortTitle === '' ? copy.actorUnknown : actor.shortTitle}</span>
                <span className="agent-hall__actor-status">
                  {!actor.enabled ? (
                    <StatusPill tone="muted" labelKey="agentHall.disabled" resolveText={(key) => resolveHallKey(copy, key, resolveText)} />
                  ) : working ? (
                    <StatusPill tone="warn" labelKey="agentHall.status.running" resolveText={(key) => resolveHallKey(copy, key, resolveText)} />
                  ) : actor.lastOccurredAt === null ? null : (
                    <span className="agent-hall__actor-time">{actorStatusText(actor.lastOccurredAt, timeOf, dayOf)}</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {collapsed ? (
        <section className="agent-hall__dutybar agent-hall__dutybar--collapsed">
          <p className="agent-hall__duty">
            {set(copy.collapsedSummary, {
              today: duty === null ? '—' : duty.today,
              running: actors.filter((actor) => actor.running > 0).length,
              usage: props.usage ?? '—'
            })}
          </p>
          <button type="button" className="agent-hall__collapse" aria-expanded={false} onClick={toggleCollapsed}>
            {copy.expand}
          </button>
        </section>
      ) : (
        <section className="agent-hall__dutybar">
          <p className="agent-hall__duty">
            {duty === null ? (
              <>
                {copy.dutyUnreadable}
                {feed.unreadable ? null : (
                  <>
                    {' '}
                    <button type="button" className="agent-hall__retry" onClick={props.onRetry}>
                      {copy.retry}
                    </button>
                  </>
                )}
              </>
            ) : (
              set(copy.duty, {
                today: duty.today,
                last: duty.lastAt === null ? '—' : timeOf(duty.lastAt),
                failed: duty.failed
              })
            )}
          </p>
          <div className="agent-hall__duty-foot">
            <span className="agent-hall__usage">{set(copy.usage, { amount: props.usage ?? '—' })}</span>
            <button type="button" className="agent-hall__collapse" aria-expanded={true} onClick={toggleCollapsed}>
              {copy.collapse}
            </button>
          </div>
        </section>
      )}

      <div className="agent-hall__activity" role="list" aria-label={copy.activityTitle}>
        {activity === null ? <p className="agent-hall__activity-empty">{copy.activityUnreadable}</p> : null}
        {activity !== null && activity.items.length === 0 ? (
          <p className="agent-hall__activity-empty">{copy.activityEmpty}</p>
        ) : null}
        {(activity?.items ?? []).map((item) => (
          <span key={item.workKey} className="agent-hall__activity-item" role="listitem" data-stalled={item.stalled ? 'true' : 'false'}>
            {activityLineOf({
              actorKey: item.actorKey,
              roleTitle: actorTitleOf(roster, item.actorKey, language),
              step: item.step,
              stalled: item.stalled,
              stalledText: set(copy.stalled, { minutes: Math.floor(STALL_MINUTES / 60_000) }),
              actorUnknown: copy.actorUnknown,
              stepTextOf: stepWord
            })}
          </span>
        ))}
      </div>

      {feed.cursorReset ? (
        <div className="agent-hall__banner agent-hall__banner--caution" role="status">
          <span>{copy.cursorReset}</span>
        </div>
      ) : null}

      {(feed.pendingNewRecords > 0 || feed.unreadable) && !inCardError ? (
        <div className="agent-hall__banner" role="status">
          {feed.unreadable ? (
            <span>{copy.unreadable}</span>
          ) : (
            <button type="button" className="agent-hall__jump" onClick={props.onLoadNewer}>
              {set(copy.newRecords, { count: feed.pendingNewRecords })}
            </button>
          )}
          {feed.unreadable ? (
            <button type="button" className="agent-hall__retry" onClick={props.onRetry}>
              {feedRetryLabel}
            </button>
          ) : null}
        </div>
      ) : null}

      {selectedActor === null ? null : (
        <p className="agent-hall__filter-hint">
          {set(copy.filterOnly, {
            name: actors.find((actor) => actor.actorKey === selectedActor)?.shortTitle ?? selectedActor
          })}
        </p>
      )}
      {feed.items.length === 0 ? (
        feed.status === 'error' ? (
          <StateView state="error" reasonCode="unreadable" action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: props.onRetry }} />
        ) : feed.status === 'ready' ? (
          (feed.hiddenFixedRoleCount ?? 0) > 0
            ? <p className="agent-hall__fixed-role-note">{platformText[language].home.panels.tasksFixedRoleOnly}</p>
            : <StateView state="empty" reasonCode="not-yet" />
        ) : (
          <StateView state="loading" />
        )
      ) : ownedItems.length === 0 ? (
        actors.find((actor) => actor.actorKey === selectedActor)?.enabled === false ? (
          <StateView state="disabled" reasonCode="capability-not-wired" />
        ) : feed.unreadable ? (
          <StateView state="error" reasonCode="unreadable" action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: props.onRetry }} />
        ) : (
          <StateView state="empty" reasonCode="not-yet" />
        )
      ) : (
        (() => {
          const groups: Array<{ day: string; items: Array<(typeof ownedItems)[number]> }> = []
          for (const item of ownedItems) {
            const day = dayOf(item.occurredAt)
            const group = groups.find((entry) => entry.day === day)
            if (group === undefined) groups.push({ day, items: [item] })
            else group.items.push(item)
          }
          return groups.map((group) => (
            <section key={group.day} className="agent-hall__day">
              <p className="agent-hall__day-title">{group.day}</p>
              <ol className="agent-hall__list">
                {group.items.map((item) => (
                  <AgentHallCard
                    key={item.workKey}
                    item={item}
                    detail={detail}
                    copy={copy}
                    roster={roster}
                    declarations={declarations}
                    language={language}
                    resolveText={resolveText}
                    timeOf={timeOf}
                    onOpen={props.onOpen}
                  />
                ))}
              </ol>
            </section>
          ))
        })()
      )}

      {feed.status === 'error' && !inCardError && !feed.unreadable ? (
        <button type="button" className="agent-hall__retry" onClick={props.onRetry}>
          {feedRetryLabel}
        </button>
      ) : null}
      {feed.items.length > 0 && props.hasMore !== false ? (
        <button type="button" className="agent-hall__earlier" onClick={props.onLoadEarlier} disabled={props.loadingEarlier === true}>
          {copy.loadEarlier}
        </button>
      ) : null}
    </section>
      <ContextMenu
        open={surfaceMenu !== null}
        anchor={surfaceMenu?.anchor ?? null}
        items={(surfaceMenu?.surfaces ?? []).map((surface): MenuItem => ({
          key: surface.id,
          labelKey: `surface:${surface.id}`
        }))}
        onSelect={(key) => {
          const chosen = surfaceMenu?.surfaces.find((surface) => surface.id === key)
          const trigger = surfaceMenu?.trigger ?? null
          setSurfaceMenu(null)
          if (chosen !== undefined) props.onOpenSurface?.(chosen, trigger)
        }}
        onClose={() => setSurfaceMenu(null)}
        ariaLabelKey="surfaceMenu"
        resolveText={(key) => {
          if (key === 'surfaceMenu') return copy.surfaceMenu
          if (key.startsWith('surface:')) {
            const surface = surfaceMenu?.surfaces.find((item) => item.id === key.slice('surface:'.length))
            if (surface !== undefined) return surface.title[language] ?? surface.title['zh-CN']
          }
          return resolveHallKey(copy, key, resolveText)
        }}
      />
    </>
  )
}
