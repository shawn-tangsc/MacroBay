/**
 * 壳层殿的容器（B2b，迁自产品 ZodiacHallContainer）：把平台通道接成页面——
 * 投影（名册/声明/值班）、列表增量、状态条、活动条、抽屉详情。
 *
 * 只经 `AgentHallClient`（平台 `window.platform.agentHall.*`）取数，不认识产品。
 * 丑牛事业部整组不画；只有主代理人一格（名册 lead）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { useShellLanguage, ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import type { HallSurfaceDeclaration } from '@platform/agent-hall/contracts/surfaces'

import { createAgentHallClient, createAgentHallFeedPorts, type AgentHallClient } from './agentHallClient'
import { useAgentHallFeed } from './useAgentHallFeed'
import { useElementInViewport } from './useElementInViewport'
import type { AgentHallFeedPorts } from './agentHallFeed'
import { hallDisplayRosterOf, hallLeadActors, hallNameRosterOf, policyOf } from './roster'
import { hallCopyOf, platformHallResolveText } from './text'
import { AgentHall, type HallActorCell } from './AgentHall'
import { TaskDetailDrawer } from './TaskDetailDrawer'
import { SurfaceHost } from './SurfaceHost'
import { registerGenericDetailDefaults, setDetailDefaultsContext } from './detailDefaults'
import './agentHall.css'

export type AgentHallContainerProps = Readonly<{
  /** 产品数据文案解析口（记录标题、字段标签、结论 labelKey）。 */
  resolveText: (key: string, params?: Record<string, string | number>) => string
  language?: AppLanguage
  /** 测试/嵌入方注入：平台数据客户端、feed 端口、投影。 */
  client?: AgentHallClient
  ports?: AgentHallFeedPorts
  projection?: AgentHallProjection
  detailOf?: (workKey: string) => Promise<WorkLogDetail>
  timeOf?: (iso: string) => string
  dayOf?: (iso: string) => string
  /** C7-1：surface 选中后的回调；C7-2 由容器接上实际抽屉渲染。 */
  onOpenSurface?: (surface: HallSurfaceDeclaration, trigger?: HTMLElement | null) => void
  /** 用例注入假 surface 装载器；生产走生成的 capabilitySurfaceLoaders。 */
  surfaceLoaders?: Parameters<typeof SurfaceHost>[0]['loaders']
}>

function useResolvedLanguage(): AppLanguage {
  return useShellLanguage()
}

export function AgentHallContainer(props: AgentHallContainerProps): ReactElement {
  const timeZone = useShellTimeZone()
  const timeOf = props.timeOf ?? ((iso: string) => formatShellClock(iso, { timeZone }) ?? '')
  const dayOf = props.dayOf ?? ((iso: string) => iso.slice(0, 10))
  const client = useMemo(() => props.client ?? createAgentHallClient(), [props.client])
  const ports = useMemo(() => props.ports ?? createAgentHallFeedPorts(client), [props.ports, client])
  /** 滚动容器就是这一屏的「在不在画面上」：右栏被折起或滚出时停订阅（页签在前台也一样）。 */
  const listRef = useRef<HTMLDivElement | null>(null)
  const inViewport = useElementInViewport(listRef)
  const feed = useAgentHallFeed({ ports, visible: inViewport, homeSentinels: true })

  const [projection, setProjection] = useState<AgentHallProjection | null>(props.projection ?? null)
  const [statuses, setStatuses] = useState<readonly WorkLogActorStatus[]>([])
  const [detail, setDetail] = useState<WorkLogDetail | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    if (props.projection !== undefined) {
      setProjection(props.projection)
      return
    }
    let alive = true
    void client
      .projection()
      .then((next) => {
        if (alive) setProjection(next)
      })
      .catch(() => {
        /* 投影读不到：0 格、不编名单（roster-missing 由平台记） */
      })
    return () => {
      alive = false
    }
  }, [client, props.projection])

  useEffect(() => {
    let alive = true
    void client
      .statusSummary()
      .then((next) => {
        if (alive) setStatuses(next)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [client])

  /** 值班条三个数（在投影里）：首挂取一次，列表增量（seq 变大）时顺带刷新，不单独订阅、不轮询。 */
  const lastSeqRef = useRef(0)
  useEffect(() => {
    const newest = feed.items[0]?.seq ?? 0
    if (newest > 0 && lastSeqRef.current > 0 && newest > lastSeqRef.current && props.projection === undefined) {
      let alive = true
      void client
        .projection()
        .then((next) => {
          if (alive) setProjection(next)
        })
        .catch(() => undefined)
      lastSeqRef.current = newest
      return () => {
        alive = false
      }
    }
    if (newest > lastSeqRef.current) lastSeqRef.current = newest
    return undefined
  }, [feed.items, client, props.projection])

  return (
    <HallBody
      props={props}
      client={client}
      feed={feed}
      projection={projection}
      statuses={statuses}
      detail={detail}
      setDetail={setDetail}
      timeOf={timeOf}
      dayOf={dayOf}
      listRef={listRef}
    />
  )
}

function HallBody(input: Readonly<{
  props: AgentHallContainerProps
  client: AgentHallClient
  feed: ReturnType<typeof useAgentHallFeed>
  projection: AgentHallProjection | null
  statuses: readonly WorkLogActorStatus[]
  detail: WorkLogDetail | null
  setDetail: (detail: WorkLogDetail | null) => void
  timeOf: (iso: string) => string
  dayOf: (iso: string) => string
  listRef: RefObject<HTMLDivElement | null>
}>): ReactElement {
  const { props, client, projection, statuses } = input
  const language = useResolvedLanguage()
  const copy = hallCopyOf(language)
  const resolveText = useMemo(
    () => platformHallResolveText(language, props.resolveText),
    [language, props.resolveText]
  )
  const slotRoster = useMemo(
    () => hallDisplayRosterOf(projection?.roster ?? [], projection?.fixedRoles),
    [projection]
  )
  const roster = useMemo(
    () => hallNameRosterOf(slotRoster, projection?.directory),
    [slotRoster, projection]
  )
  const declarations = projection?.declarations ?? []
  const duty = projection?.duty ?? null
  const policy = useMemo(() => policyOf(slotRoster), [slotRoster])

  useEffect(() => {
    setDetailDefaultsContext({ roster, declarations, language, copy, resolveText })
    registerGenericDetailDefaults(roster.map((entry) => entry.agentId))
  }, [roster, declarations, language, copy, resolveText])

  const actors: readonly HallActorCell[] = useMemo(
    () =>
      hallLeadActors(slotRoster, declarations, language).map((actor) => {
        const status = statuses.find((entry) => entry.actorKey === actor.actorKey)
        return Object.freeze({
          ...actor,
          running: status?.running ?? 0,
          todayCount: status?.todayCount ?? 0,
          lastOccurredAt: status?.lastOccurredAt ?? null
        })
      }),
    [slotRoster, declarations, language, statuses]
  )

  const leadOf = useCallback((actorKey: string) => policy.leadOf(actorKey), [policy])
  const onOpen = useCallback(
    (workKey: string) => {
      const load = props.detailOf ?? client.detail
      void load(workKey)
        .then((next) => input.setDetail(next))
        .catch(() => input.setDetail(null))
    },
    [props.detailOf, client, input]
  )
  const onClose = useCallback(() => input.setDetail(null), [input])
  const [surface, setSurface] = useState<Readonly<{
    declaration: HallSurfaceDeclaration
    returnFocusTo: HTMLElement | null
  }> | null>(null)
  const onOpenSurface = useCallback((declaration: HallSurfaceDeclaration, trigger?: HTMLElement | null) => {
    if (props.onOpenSurface !== undefined) {
      props.onOpenSurface(declaration, trigger)
      return
    }
    setSurface({ declaration, returnFocusTo: trigger ?? null })
  }, [props.onOpenSurface])
  const onCloseSurface = useCallback(() => setSurface(null), [])

  /** 滚到底自动加载：列表底部零高度哨兵进视口就取更早一页；到底/在飞由 feed 自己挡。 */
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const sentinelInView = useElementInViewport(sentinelRef)
  useEffect(() => {
    if (!sentinelInView || !input.feed.hasMore || input.feed.loadingOlder) return
    input.feed.loadOlder()
  }, [sentinelInView, input.feed])

  /**
   * 新行：读者在顶部就直接算看到；已经往下滚就只计数、**不碰 scrollTop**；
   * 点「N 条新记录」才回到顶部并清零。
   */
  const seenMaxSeq = useRef(0)
  const [newCount, setNewCount] = useState(0)
  useEffect(() => {
    const newest = input.feed.items[0]?.seq ?? 0
    if (input.feed.items.length === 0) return
    const scrolled = (input.listRef.current?.scrollTop ?? 0) > 0
    if (!scrolled) {
      seenMaxSeq.current = Math.max(seenMaxSeq.current, newest)
      setNewCount(0)
      return
    }
    const unseen = input.feed.items.filter((item) => item.seq > seenMaxSeq.current).length
    setNewCount(unseen)
  }, [input.feed.items, input.listRef])
  const jumpToLatest = useCallback(() => {
    seenMaxSeq.current = input.feed.items[0]?.seq ?? seenMaxSeq.current
    setNewCount(0)
    input.listRef.current?.scrollTo?.({ top: 0 })
    if (input.listRef.current) input.listRef.current.scrollTop = 0
  }, [input.feed.items, input.listRef])

  /**
   * 抽屉开着的时候也要跟着走：列表里这一条的最新 seq 变了（又写了一版）就重取详情；
   * 取不到保持原样，不清空已经看到的内容。
   */
  useEffect(() => {
    if (input.detail === null) return
    const latest = input.feed.items.find((item) => item.workKey === input.detail?.workKey)
    const openSeq = input.detail.items.at(-1)?.seq ?? -1
    if (latest === undefined || latest.seq <= openSeq) return
    const load = props.detailOf ?? client.detail
    void load(input.detail.workKey)
      .then((next) => input.setDetail(next))
      .catch(() => undefined)
  }, [input.detail, input.feed.items, props.detailOf, client.detail, input])

  return (
    <ShellLanguageProvider language={language}>
      <div ref={input.listRef} className="agent-hall__scroll">
        <AgentHall
          feed={{
            ...input.feed,
            pendingNewRecords: input.feed.unreadable ? input.feed.pendingNewRecords : newCount
          }}
        actors={actors}
        activity={input.feed.activity}
        duty={duty}
        detail={input.detail}
        roster={roster}
        declarations={declarations}
        language={language}
        copy={copy}
        resolveText={resolveText}
        timeOf={input.timeOf}
        dayOf={input.dayOf}
        usage={null}
        onRetry={input.feed.retry}
        onLoadNewer={jumpToLatest}
        onLoadEarlier={input.feed.loadOlder}
        hasMore={input.feed.hasMore}
        loadingEarlier={input.feed.loadingOlder}
        onOpen={onOpen}
        onOpenSurface={onOpenSurface}
        leadOf={leadOf}
        />
        {/* 滚到底的哨兵：零高度、不上屏、不给读屏念；进视口就加载下一批。 */}
        <div ref={sentinelRef} className="agent-hall__sentinel" aria-hidden="true" />
        <TaskDetailDrawer
          detail={input.detail}
          copy={copy}
          roster={roster}
          declarations={declarations}
          language={language}
          resolveText={resolveText}
          onClose={onClose}
          timeOf={input.timeOf}
          leadOf={leadOf}
        />
        {surface === null ? null : (
          <SurfaceHost
            surface={surface.declaration}
            language={language}
            onClose={onCloseSurface}
            {...(surface.returnFocusTo === null ? {} : { returnFocusTo: surface.returnFocusTo })}
            {...(props.surfaceLoaders === undefined ? {} : { loaders: props.surfaceLoaders })}
          />
        )}
      </div>
    </ShellLanguageProvider>
  )
}
