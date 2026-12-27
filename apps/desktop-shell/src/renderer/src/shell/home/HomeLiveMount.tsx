/**
 * 首页真实模式容器（§11.1.3）：只走 agent-hall client 端口（底层是平台 agentHall.* 通道，
 * 页面这里零宿主调用字面量），不依赖产品静态快照。
 *
 * 读口：projection / statusSummary / list({reportableOnly,homeSentinels}) / stream / copy；
 * 事件：onAppended 增量（afterSeq）+ onStream 重拉；记录与殿同源。
 * 三态：首载 loading、读失败 error（可重试，不降级示例）、成功即首页（各区块空态由页面画）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogDetail, WorkLogListItem } from '@platform/agent-hall/read/workLogShapes'
import { parseAgentHallAppended } from '@platform/agent-hall/runtime/events'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'

import { createAgentHallLivePorts, type AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { mergeWorkLogItems } from '../agent-hall/agentHallFeed'
import { TaskDetailDrawer } from '../agent-hall/TaskDetailDrawer'
import { hallDisplayRosterOf, hallNameRosterOf, policyOf } from '../agent-hall/roster'
import { hallCopyOf } from '../agent-hall/text'
import { registerGenericDetailDefaults, setDetailDefaultsContext } from '../agent-hall/detailDefaults'
import { loadRendererBootModules } from '../bootModules'
import { HomePage } from './HomePage'
import { HomeHeaderActionsMount } from './HomeHeaderActionsMount'
import { useHomeCopyResolver } from './homeCopyResolver'
import { buildHomeLiveScreen, homeCopyRequestsOf } from './homeLiveScreen'
import type { HomeReturnFocusRequest } from './useHomeReturnFocus'
import { useHomeRoleFilter } from './useHomeRoleFilter'
import { useHomeStreamLog } from './useHomeStreamLog'
import { useHomeDshDailyUsage } from './useHomeDshDailyUsage'

export const HOME_LIVE_PAGE_LIMIT = 20

type LiveReadyState = Readonly<{
  status: 'ready'
  projection: AgentHallProjection
  statuses: readonly WorkLogActorStatus[]
  items: readonly WorkLogListItem[]
  hiddenFixedRoleItems: readonly WorkLogListItem[]
  hiddenFixedRoleCount: number
  copyTexts: readonly (string | null)[]
  hasMore: boolean
}>

type LiveState = Readonly<{ status: 'loading' }> | Readonly<{ status: 'error'; reason: string }> | LiveReadyState

export function HomeLiveMount(props: Readonly<{
  language: AppLanguage
  timeZone?: string
  /** 测试/嵌入注入；缺省经 agent-hall client 走平台 agentHall 通道。 */
  ports?: AgentHallLivePorts
  /** 能力落点（隐藏页或 surface 抽屉）是否可打开；壳主窗按生成注册表传入，分离首页页窗本轮不接。 */
  canOpenCapability?: (capabilityId: string) => boolean
  /** 打开能力落点（隐藏页或 surface 抽屉）；trigger 为被点击的首页节点，供抽屉关闭后回焦。 */
  onOpenCapability?: (capabilityId: string, trigger?: HTMLElement | null) => void
  /** 从能力隐藏页返回首页时的一次性焦点请求（普通进首页不传）。 */
  returnFocus?: HomeReturnFocusRequest
  onReturnFocusHandled?: () => void
}>): ReactElement {
  const { language, timeZone, canOpenCapability, onOpenCapability, returnFocus, onReturnFocusHandled } = props
  const ports = useMemo(() => props.ports ?? createAgentHallLivePorts(), [props.ports])
  const active = usePageActive()
  const [state, setState] = useState<LiveState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [dshRefresh, setDshRefresh] = useState(0)
  const bumpDshRefresh = useCallback((): void => { setDshRefresh((value) => value + 1) }, [])
  const copy = hallCopyOf(language)
  const resolveText = useHomeCopyResolver(language, ports)
  const projection = state.status === 'ready' ? state.projection : null
  const slotRoster = useMemo(
    () => (projection === null ? EMPTY_ROSTER : hallDisplayRosterOf(projection.roster, projection.fixedRoles)),
    [projection]
  )
  const roster = useMemo(
    () => hallNameRosterOf(slotRoster, projection?.directory),
    [slotRoster, projection]
  )
  const declarations = state.status === 'ready' ? state.projection.declarations : EMPTY_DECLARATIONS
  const policy = useMemo(() => policyOf(slotRoster), [slotRoster])
  // §9.18 lead 角色卡＝自己 + 名下小弟（按 leadOf 归属）；全部＝不过滤。
  const actorKeysForRole = useCallback((actorId: string): readonly string[] => {
    const keys = new Set<string>([actorId])
    for (const entry of slotRoster) {
      if (policy.leadOf(entry.agentId) === actorId) keys.add(entry.agentId)
    }
    return [...keys]
  }, [slotRoster, policy])
  const { selectedRoleId, roleView, toggleRole, retryRole, loadOlderRole } = useHomeRoleFilter({
    ports, language, limit: HOME_LIVE_PAGE_LIMIT, actorKeysForRole
  })
  const roleActorKeys = useMemo(
    () => (selectedRoleId === null ? undefined : actorKeysForRole(selectedRoleId)),
    [selectedRoleId, actorKeysForRole]
  )
  const streamLog = useHomeStreamLog({
    ports, active,
    ...(roleActorKeys === undefined ? {} : { actorKeys: roleActorKeys }),
    onStreamEvent: bumpDshRefresh
  })
  const [detail, setDetail] = useState<WorkLogDetail | null>(null)
  const [openKey, setOpenKey] = useState<string | null>(null)
  const detailRequestRef = useRef(0)
  const itemsRef = useRef<readonly WorkLogListItem[]>([])
  const hiddenItemsRef = useRef<readonly WorkLogListItem[]>([])
  const cursorRef = useRef<number | null>(null)
  const olderCursorRef = useRef<number | null>(null)
  const hasMoreRef = useRef(false)
  const pullInFlightRef = useRef(false)
  const queuedRef = useRef(false)

  useEffect(() => {
    if (state.status !== 'ready') return
    setDetailDefaultsContext({ roster, declarations, language, copy, resolveText })
    registerGenericDetailDefaults(roster.map((entry) => entry.agentId))
  }, [state.status, roster, declarations, language, copy, resolveText])

  const openTask = useCallback(
    (workKey: string): void => {
      setOpenKey(workKey)
      setDetail(null)
      const request = detailRequestRef.current + 1
      detailRequestRef.current = request
      void ports
        .detail(workKey)
        .then((next) => {
          if (detailRequestRef.current === request) setDetail(next)
        })
        .catch(() => {
          if (detailRequestRef.current === request) {
            setDetail(null)
            setOpenKey(null)
          }
        })
    },
    [ports]
  )
  const closeTask = useCallback((): void => {
    detailRequestRef.current += 1
    setOpenKey(null)
    setDetail(null)
  }, [])

  useEffect(() => {
    let cancelled = false
    itemsRef.current = []
    hiddenItemsRef.current = []
    cursorRef.current = null
    olderCursorRef.current = null
    hasMoreRef.current = false
    pullInFlightRef.current = false
    queuedRef.current = false

    const loadAll = async (): Promise<void> => {
      setState({ status: 'loading' })
      try {
        // 产品渲染层启动模块（头像 URL 等）先求值完，首页加载态等它完成再出正文。
        await loadRendererBootModules()
        const [projection, statuses, page] = await Promise.all([
          ports.projection(),
          ports.statusSummary(),
          ports.list({ limit: HOME_LIVE_PAGE_LIMIT, reportableOnly: true, homeSentinels: true }),
          streamLog.loadInitial()
        ])
        if (cancelled) return
        const hiddenFixedRoleItems = page.hiddenFixedRoleItems ?? []
        const copyTexts = await ports.copy({ language, requests: homeCopyRequestsOf([...page.items, ...hiddenFixedRoleItems]) })
        if (cancelled) return
        itemsRef.current = page.items
        hiddenItemsRef.current = hiddenFixedRoleItems
        cursorRef.current = page.items[0]?.seq ?? page.nextAfterSeq ?? null
        // 向后翻只用读口给的 nextBeforeSeq；首屏哨兵只进 items，不能拿合并后的 min(seq) 当游标。
        olderCursorRef.current = page.nextBeforeSeq
        hasMoreRef.current = page.hasMore
        setState({
          status: 'ready',
          projection,
          statuses,
          items: page.items,
          hiddenFixedRoleItems,
          hiddenFixedRoleCount: page.hiddenFixedRoleCount ?? 0,
          copyTexts,
          hasMore: page.hasMore
        })
      } catch (error) {
        if (!cancelled) setState({ status: 'error', reason: error instanceof Error ? error.message : 'load failed' })
      }
    }

    const pullIncremental = async (): Promise<void> => {
      const cursor = cursorRef.current
      if (cursor === null) return
      pullInFlightRef.current = true
      try {
        const page = await ports.list({ afterSeq: cursor, limit: HOME_LIVE_PAGE_LIMIT, reportableOnly: true })
        if (cancelled) return
        const merged = mergeWorkLogItems(itemsRef.current, page.items)
        const hiddenMerged = mergeWorkLogItems(hiddenItemsRef.current, page.hiddenFixedRoleItems ?? [])
        const [copyTexts, statuses, projection] = await Promise.all([
          ports.copy({ language, requests: homeCopyRequestsOf([...merged, ...hiddenMerged]) }),
          ports.statusSummary().catch(() => undefined),
          ports.projection().catch(() => undefined)
        ])
        if (cancelled) return
        const nextCursor = page.nextAfterSeq ?? Math.max(cursor, ...page.items.map((item) => item.seq))
        cursorRef.current = nextCursor
        itemsRef.current = merged
        hiddenItemsRef.current = hiddenMerged
        setState((previous) =>
          previous.status === 'ready'
            ? {
                ...previous,
                items: merged,
                hiddenFixedRoleItems: hiddenMerged,
                hiddenFixedRoleCount: previous.hiddenFixedRoleCount + (page.hiddenFixedRoleCount ?? 0),
                copyTexts,
                ...(statuses === undefined ? {} : { statuses }),
                ...(projection === undefined ? {} : { projection })
              }
            : previous
        )
      } catch {
        // 读失败保留已读到的行，不清空、不降级示例。
      } finally {
        pullInFlightRef.current = false
        if (queuedRef.current && !cancelled) {
          queuedRef.current = false
          void pullIncremental()
        }
      }
    }

    const unsubscribeAppended = ports.subscribeAppended((raw) => {
      bumpDshRefresh()
      const payload = parseAgentHallAppended(raw)
      if (payload === undefined) return
      if (cursorRef.current !== null && payload.maxSeq <= cursorRef.current) return
      if (pullInFlightRef.current) {
        queuedRef.current = true
        return
      }
      void pullIncremental()
    })
    const refreshProjection = async (): Promise<void> => {
      const [nextProjection, nextStatuses] = await Promise.all([
        ports.projection().catch(() => undefined),
        ports.statusSummary().catch(() => undefined)
      ])
      if (cancelled) return
      setState((previous) =>
        previous.status === 'ready'
          ? {
              ...previous,
              ...(nextProjection === undefined ? {} : { projection: nextProjection }),
              ...(nextStatuses === undefined ? {} : { statuses: nextStatuses })
            }
          : previous
      )
    }
    const unsubscribeActivity = ports.subscribeActivity?.(() => {
      void refreshProjection()
    }) ?? (() => undefined)
    void loadAll()
    return () => {
      cancelled = true
      unsubscribeAppended()
      unsubscribeActivity()
    }
  }, [ports, language, attempt, streamLog.loadInitial, bumpDshRefresh])

  const loadOlder = useCallback((): void => {
    if (loadOlderRole()) return
    if (loadingOlder || !hasMoreRef.current || itemsRef.current.length === 0) return
    const oldest = olderCursorRef.current
    if (oldest === null) return
    setLoadingOlder(true)
    void (async () => {
      try {
        const page = await ports.list({ beforeSeq: oldest, limit: HOME_LIVE_PAGE_LIMIT, reportableOnly: true })
        const merged = mergeWorkLogItems(itemsRef.current, page.items)
        const hiddenMerged = mergeWorkLogItems(hiddenItemsRef.current, page.hiddenFixedRoleItems ?? [])
        const copyTexts = await ports.copy({ language, requests: homeCopyRequestsOf([...merged, ...hiddenMerged]) })
        itemsRef.current = merged
        hiddenItemsRef.current = hiddenMerged
        olderCursorRef.current = page.nextBeforeSeq
        hasMoreRef.current = page.hasMore
        setState((previous) =>
          previous.status === 'ready'
            ? {
                ...previous,
                items: merged,
                hiddenFixedRoleItems: hiddenMerged,
                hiddenFixedRoleCount: previous.hiddenFixedRoleCount + (page.hiddenFixedRoleCount ?? 0),
                copyTexts,
                hasMore: page.hasMore
              }
            : previous
        )
      } catch {
        // 取更早失败：保留已读行，读者可再试。
      } finally {
        setLoadingOlder(false)
      }
    })()
  }, [loadOlderRole, loadingOlder, ports, language])

  const screen = useMemo(() => {
    if (state.status !== 'ready') return null
    const baseScreen = buildHomeLiveScreen({
      language,
      ...(timeZone === undefined ? {} : { timeZone }),
      projection: state.projection,
      statuses: state.statuses,
      items: state.items,
      hiddenFixedRoleItems: state.hiddenFixedRoleItems,
      lines: streamLog.state.lines,
      hiddenFixedRoleCount: state.hiddenFixedRoleCount,
      copyTexts: state.copyTexts
    })
    if (roleView === null) return baseScreen
    const currentRole = roleView
    const activeItems = currentRole.status === 'ready' ? currentRole.items : []
    const activeCopyTexts = currentRole.status === 'ready' ? currentRole.copyTexts : []
    // §9.18 角色筛选的流水由读口按 actorKeys 服务端过滤后分页；这里再按同一 owner 集合兜底（旧假端口不认 actorKeys）。
    const activeLines = streamLog.state.lines.filter((line) =>
      line.actorKey !== undefined && roleActorKeys !== undefined && roleActorKeys.includes(line.actorKey))
    const activeScreen = buildHomeLiveScreen({
      language,
      ...(timeZone === undefined ? {} : { timeZone }),
      projection: state.projection,
      statuses: state.statuses,
      items: activeItems,
      hiddenFixedRoleItems: [],
      lines: activeLines,
      hiddenFixedRoleCount: 0,
      copyTexts: activeCopyTexts
    })
    const { tasksHiddenFixedRoles: _baseHidden, ...baseRest } = baseScreen
    return {
      ...baseRest,
      tasks: activeScreen.tasks,
      terminalIntro: activeScreen.terminalIntro,
      ...(activeScreen.tasksHiddenFixedRoles === true ? { tasksHiddenFixedRoles: true as const } : {})
    }
  }, [roleView, state, language, timeZone, streamLog.state.lines, roleActorKeys])

  const dshDays = useMemo(() => {
    if (screen === null) return []
    const set = new Set<string>()
    for (const task of screen.tasks) if (task.day !== '') set.add(task.day)
    return [...set].sort()
  }, [screen])
  const dshUsage = useHomeDshDailyUsage({
    ports,
    ...(timeZone === undefined ? {} : { timeZone }),
    days: dshDays,
    active,
    refreshKey: `${attempt}:${dshRefresh}`
  })

  if (state.status === 'loading') return <StateView state="loading" size="lg" />
  if (state.status === 'error') {
    return (
      <StateView
        state="error"
        reasonCode="operation-failed"
        size="lg"
        details={{ bodyText: state.reason }}
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => setAttempt((current) => current + 1) }}
      />
    )
  }
  const leadOf = (actorKey: string): string | undefined => policy.leadOf(actorKey)
  return (
    <>
      <HomePage
        language={language}
        {...(timeZone === undefined ? {} : { timeZone })}
        screen={screen!}
        dshUsage={dshUsage}
        onLoadEarlier={loadOlder}
        {...(roleView === null
          ? { hasMoreTasks: state.hasMore, loadingEarlier: loadingOlder }
          : {
              hasMoreTasks: roleView.status === 'ready' ? roleView.hasMore : false,
              loadingEarlier: roleView.loadingOlder
            })}
        onOpenTask={openTask}
        selectedTaskId={detail?.workKey ?? openKey}
        headerActions={<HomeHeaderActionsMount />}
        selectedRoleId={selectedRoleId}
        onToggleRole={toggleRole}
        tasksLoading={roleView?.status === 'loading'}
        {...(roleView?.status === 'error' && roleView.reason !== undefined ? { tasksError: roleView.reason } : {})}
        onRetryTasks={retryRole}
        {...(canOpenCapability === undefined ? {} : { canOpenCapability })}
        {...(onOpenCapability === undefined ? {} : { onOpenCapability })}
        {...(returnFocus === undefined ? {} : { returnFocus })}
        {...(onReturnFocusHandled === undefined ? {} : { onReturnFocusHandled })}
        hasMoreLogs={streamLog.state.hasMoreBefore}
        loadingEarlierLogs={streamLog.state.loadingOlder}
        onLoadEarlierLogs={streamLog.loadOlder}
        onRetryTerminal={streamLog.retry}
        {...(streamLog.state.status === 'loading' ? { terminalLoading: true } : {})}
        {...(streamLog.state.status === 'error'
          ? { terminalError: streamLog.state.reason ?? 'load failed' }
          : {})}
      />
      <ShellLanguageProvider language={language}>
        <TaskDetailDrawer
          detail={detail}
          copy={copy}
          roster={roster}
          declarations={declarations}
          language={language}
          resolveText={resolveText}
          onClose={closeTask}
          leadOf={leadOf}
        />
      </ShellLanguageProvider>
    </>
  )
}

const EMPTY_ROSTER: AgentHallProjection['roster'] = Object.freeze([])
const EMPTY_DECLARATIONS: AgentHallProjection['declarations'] = Object.freeze([])
