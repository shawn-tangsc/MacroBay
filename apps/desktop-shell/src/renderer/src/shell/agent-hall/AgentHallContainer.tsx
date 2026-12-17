/**
 * 壳层殿的容器（B2b，迁自产品 ZodiacHallContainer）：把平台通道接成页面——
 * 投影（名册/声明/值班）、列表增量、状态条、活动条、抽屉详情。
 *
 * 只经 `AgentHallClient`（平台 `window.platform.agentHall.*`）取数，不认识产品。
 * 丑牛事业部整组不画；只有主代理人一格（名册 lead）。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { useShellLanguage, ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'

import { createAgentHallClient, createAgentHallFeedPorts, type AgentHallClient } from './agentHallClient'
import { useAgentHallFeed } from './useAgentHallFeed'
import type { AgentHallFeedPorts } from './agentHallFeed'
import { hallLeadActors, policyOf } from './roster'
import { hallCopyOf } from './text'
import { AgentHall, type HallActorCell } from './AgentHall'
import { TaskDetailDrawer } from './TaskDetailDrawer'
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
  const feed = useAgentHallFeed({ ports, visible: true, homeSentinels: true })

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
}>): ReactElement {
  const { props, client, projection, statuses } = input
  const language = useResolvedLanguage()
  const copy = hallCopyOf(language)
  const roster = projection?.roster ?? []
  const declarations = projection?.declarations ?? []
  const duty = projection?.duty ?? null
  const policy = useMemo(() => policyOf(roster), [roster])

  useEffect(() => {
    setDetailDefaultsContext({ roster, declarations, language, copy, resolveText: props.resolveText })
    registerGenericDetailDefaults(roster.map((entry) => entry.agentId))
  }, [roster, declarations, language, copy, props.resolveText])

  const actors: readonly HallActorCell[] = useMemo(
    () =>
      hallLeadActors(roster, declarations, language).map((actor) => {
        const status = statuses.find((entry) => entry.actorKey === actor.actorKey)
        return Object.freeze({
          ...actor,
          running: status?.running ?? 0,
          todayCount: status?.todayCount ?? 0,
          lastOccurredAt: status?.lastOccurredAt ?? null
        })
      }),
    [roster, declarations, language, statuses]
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

  return (
    <ShellLanguageProvider language={language}>
      <AgentHall
        feed={input.feed}
        actors={actors}
        activity={input.feed.activity}
        duty={duty}
        detail={input.detail}
        roster={roster}
        declarations={declarations}
        language={language}
        copy={copy}
        resolveText={props.resolveText}
        timeOf={input.timeOf}
        dayOf={input.dayOf}
        usage={null}
        onRetry={input.feed.retry}
        onLoadNewer={() => input.feed.retry()}
        onLoadEarlier={input.feed.loadOlder}
        hasMore={input.feed.hasMore}
        loadingEarlier={input.feed.loadingOlder}
        onOpen={onOpen}
        leadOf={leadOf}
      />
      <TaskDetailDrawer
        detail={input.detail}
        copy={copy}
        roster={roster}
        declarations={declarations}
        language={language}
        resolveText={props.resolveText}
        onClose={onClose}
        timeOf={input.timeOf}
        leadOf={leadOf}
      />
    </ShellLanguageProvider>
  )
}
