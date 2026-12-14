import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { useElementInViewport } from '../../../features/zodiac-hall/useElementInViewport'
import { useWorkLogFeed } from '../../../features/zodiac-hall/useWorkLogFeed'
import type { WorkLogFeedPorts } from '../../../features/zodiac-hall/workLogFeed'
import { createWorkLogFeedPorts, createWorkLogClient } from '../../../shared/ipc/workLogClient'
import { createChannelDispatchDutyClient, type ChannelDispatchDutyResult } from '../../../shared/ipc/channelDispatchDutyClient'
import { createOxDivisionClient } from '../../../shared/ipc/oxDivisionClient'
import type { WorkLogActorStatus } from '../../../../contracts/workLog'
import type { OxDivisionMember } from '../../../../contracts/oxDivision'
import type { WorkLogActivitySnapshot } from '../../../../service/intelligence/store/workLogActivity'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'
import type { PostRunSource } from '../../../../contracts/postRunSource'
import { ZodiacHall } from './ZodiacHall'
import { TaskDetailDrawer } from './TaskDetailDrawer'

/**
 * 殿的容器：把三个只读读口接成页面（列表增量、状态条、活动条、抽屉详情）。
 *
 * 「读者已往下滚，就不许把视口顶走」在这里落：新行进来时只更新列表数据，不碰 `scrollTop`；
 * 同时按「比上次看到的最大 seq 多几条」浮一条可点的提示。点它才滚回顶部并把计数清零。
 */
export type ZodiacHallContainerProps = Readonly<{
  ports?: WorkLogFeedPorts & Readonly<{ statusSummary?: () => Promise<readonly WorkLogActorStatus[]>
    /** 小弟名单的只读读口（主进程 IPC）；不给就用默认的，拿不到由容器进「读取失败」态。 */
    divisionMembers?: () => Promise<readonly OxDivisionMember[]> }>
  detailOf?: (workKey: string) => Promise<WorkLogDetail>
  resolveText: (key: string, params?: Record<string, string | number>) => string
  /** 不传就用平台时钟格式（今天只给时间、跨天给日期+时间）。 */
  timeOf?: (iso: string) => string
  duty?: Readonly<{ today: number; lastAt: string | null; failed: number }> | null
  /** 值班条读口（不传就用默认 IPC 客户端）；测试与嵌入方可注入。 */
  dutyOf?: () => Promise<ChannelDispatchDutyResult>
  /**
   * 丑牛带的小弟（分组与组长由创建入口自动带上）。传了就直接用（夹具/嵌入方），
   * 不传就从只读 IPC 拉——**拉失败进「读取失败」态，不画成「还没有小弟」**。
   */
  divisionMembers?: readonly OxDivisionMember[]
  /**
   * 发帖单的账（帖库 post＋attempts）：殿列表结论以账为准，和抽屉同一个投影。
   * 不传就用默认 IPC 读口；拿不到的单退回工作记录。
   */
  postRunSource?: (requestKey: string) => Promise<PostRunSource | null>
}>

function defaultPorts() {
  const client = createWorkLogClient()
  const dutyClient = createChannelDispatchDutyClient()
  const division = createOxDivisionClient()
  return { ...createWorkLogFeedPorts(client), statusSummary: client.statusSummary, detailOf: client.detail,
    divisionMembers: division.members, dutyOf: dutyClient.summary, postRunSource: client.postRunSource }
}

export function ZodiacHallContainer(props: ZodiacHallContainerProps): ReactElement {
  const ports = useMemo(() => props.ports ?? defaultPorts(), [props.ports])
  const timeZone = useShellTimeZone()
  const timeOf = props.timeOf ?? ((iso: string) => formatShellClock(iso, { timeZone }) ?? '')
  /** 滚动容器就是这一屏的「在不在画面上」：右栏被折起或滚出时停订阅（页签在前台也一样）。 */
  const listRef = useRef<HTMLDivElement | null>(null)
  const inViewport = useElementInViewport(listRef)
  /** 首屏带哨兵：每只生肖的最近一条必须在首页（用户 2026-12-14，否则「某只今天没干」是假象）。 */
  const feed = useWorkLogFeed({ ports, visible: inViewport, homeSentinels: true })
  /**
   * 滚到底自动加载（用户 2026-12-14）：列表底部放一个零高度哨兵，进视口就取更早一页；
   * 「加载更早」按钮留作兜底（到底了就不画）。取失败时 `feed` 进错误态并放开重入，不会再自动连拉。
   */
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const sentinelInView = useElementInViewport(sentinelRef)
  useEffect(() => {
    if (!sentinelInView || !feed.hasMore || feed.loadingOlder) return
    feed.loadOlder()
  }, [sentinelInView, feed])
  const [actors, setActors] = useState<readonly WorkLogActorStatus[]>([])
  const [divisionMembers, setDivisionMembers] = useState<readonly OxDivisionMember[]>([])
  const [membersState, setMembersState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [activitySnapshot, setActivitySnapshot] = useState<WorkLogActivitySnapshot | null>(null)
  /** 值班条三个数（只在首挂与列表增量时取，不轮询）。 */
  const [duty, setDuty] = useState<Readonly<{ today: number; lastAt: string | null; failed: number }> | null>(null)
  const lastSeqRef = useRef(0)
  const [detail, setDetail] = useState<WorkLogDetail | null>(null)
  /** 每单的账：拿到之前是 undefined（退回工作记录），拿到 null ＝帖库里确实没有这一单。 */
  const [accounts, setAccounts] = useState<Readonly<Record<string, PostRunSource | null>>>({})
  const seenMaxSeq = useRef(0)
  const [newCount, setNewCount] = useState(0)

  /**
   * 小弟名单（用户 2026-12-10）：有 prop 就用 prop（夹具与嵌入方），否则走只读 IPC 拉一次。
   * 拉失败进 error——那句话说「读取失败」，与「还没有小弟」不同（口径：没有与拿不到必须分开）。
   */
  useEffect(() => {
    if (props.divisionMembers !== undefined) { setDivisionMembers(props.divisionMembers); setMembersState('ready'); return }
    const load = ports.divisionMembers
    if (load === undefined) { setMembersState('ready'); return }
    let alive = true
    void load().then((next) => { if (alive) { setDivisionMembers(next); setMembersState('ready') } })
      .catch(() => { if (alive) { setDivisionMembers([]); setMembersState('error') } })
    return () => { alive = false }
  }, [ports, props.divisionMembers])

  // 值班条：首挂取一次；之后只在列表增量（seq 变大）时顺带刷新，不单独订阅、不轮询。
  useEffect(() => {
    if (props.duty !== undefined) return
    const load = props.dutyOf ?? (ports as { dutyOf?: () => Promise<ChannelDispatchDutyResult> }).dutyOf
    if (load === undefined) return
    let alive = true
    void load().then((result) => { if (alive && result.state === 'available') setDuty(result.duty) }).catch(() => undefined)
    return () => { alive = false }
  }, [ports, props.duty, props.dutyOf])
  useEffect(() => {
    if (props.duty !== undefined) return
    const newest = feed.items[0]?.seq ?? 0
    if (newest > 0 && lastSeqRef.current > 0 && newest > lastSeqRef.current) {
      const load = props.dutyOf ?? (ports as { dutyOf?: () => Promise<ChannelDispatchDutyResult> }).dutyOf
      void load?.().then((result) => { if (result.state === 'available') setDuty(result.duty) }).catch(() => undefined)
    }
    if (newest > lastSeqRef.current) lastSeqRef.current = newest
  }, [feed.items, ports, props.duty, props.dutyOf])

  // 状态条与活动条：一次拉，活动事件到来时由 feed 里的快照带着更新。
  useEffect(() => {
    let alive = true
    void ports.statusSummary?.().then((next: readonly WorkLogActorStatus[]) => { if (alive) setActors(next) }).catch(() => undefined)
    return () => { alive = false }
  }, [ports])
  useEffect(() => {
    if (feed.activity !== null) setActivitySnapshot(feed.activity)
  }, [feed.activity])

  // 新行：读者在顶部就直接算看到；已经往下滚就只计数，不碰 scrollTop。
  useEffect(() => {
    const newest = feed.items[0]?.seq ?? 0
    if (feed.items.length === 0) return
    const scrolled = (listRef.current?.scrollTop ?? 0) > 0
    if (!scrolled) {
      seenMaxSeq.current = Math.max(seenMaxSeq.current, newest)
      setNewCount(0)
      return
    }
    const unseen = feed.items.filter((item) => item.seq > seenMaxSeq.current).length
    setNewCount(unseen)
  }, [feed.items])

  const jumpToLatest = useCallback(() => {
    seenMaxSeq.current = feed.items[0]?.seq ?? seenMaxSeq.current
    setNewCount(0)
    listRef.current?.scrollTo?.({ top: 0 })
    if (listRef.current) listRef.current.scrollTop = 0
  }, [feed.items])

  // 殿列表要按账显示结论：为发帖单取一次 post＋attempts，拿到后不再重复取。
  useEffect(() => {
    const reader = props.postRunSource ?? (ports as { postRunSource?: (requestKey: string) => Promise<PostRunSource | null> }).postRunSource
    if (reader === undefined) return undefined
    const missing = feed.items.filter((item) => item.workKey.startsWith('askbot:') && accounts[item.workKey] === undefined)
    if (missing.length === 0) return undefined
    let alive = true
    for (const item of missing) {
      const requestKey = item.workKey.slice('askbot:'.length)
      void reader(requestKey)
        .then((source) => { if (alive) setAccounts((prev) => ({ ...prev, [item.workKey]: source })) })
        .catch(() => { if (alive) setAccounts((prev) => ({ ...prev, [item.workKey]: null })) })
    }
    return () => { alive = false }
  }, [accounts, feed.items, ports, props.postRunSource])

  const loadDetail = useCallback((workKey: string) => {
    const loader = props.detailOf ?? (ports as { detailOf?: (key: string) => Promise<WorkLogDetail> }).detailOf
    void loader?.(workKey).then((next) => setDetail(next)).catch(() => setDetail(null))
  }, [props.detailOf, ports])

  const open = useCallback((workKey: string) => { loadDetail(workKey) }, [loadDetail])

  /**
   * 抽屉开着的时候也要跟着走（用户 2026-12-13：「外面都完成了，里面都没变化」）。
   *
   * 判据：列表里这一条的最新 `seq` 变了（= 又写了一版），就重新取一次详情；
   * 取不到就保持原样，不把已经看到的内容清空。
   */
  useEffect(() => {
    if (detail === null) return
    const latest = feed.items.find((item) => item.workKey === detail.workKey)
    const openSeq = detail.items.at(-1)?.seq ?? -1
    if (latest === undefined || latest.seq <= openSeq) return
    loadDetail(detail.workKey)
  }, [detail, feed.items, loadDetail])

  return (
    <div ref={listRef} className="zodiac-hall__scroll">
      <ZodiacHall
        feed={{ ...feed, pendingNewRecords: feed.unreadable ? feed.pendingNewRecords : newCount }}
        actors={actors}
        activity={activitySnapshot}
        duty={props.duty ?? duty}
        detail={null}
        accountOf={(workKey) => accounts[workKey]}
        timeOf={timeOf}
        resolveText={props.resolveText}
        onRetry={feed.retry}
        onLoadNewer={jumpToLatest}
        onLoadEarlier={feed.loadOlder}
        hasMore={feed.hasMore}
        loadingEarlier={feed.loadingOlder}
        divisionMembers={divisionMembers}
        divisionMembersState={membersState}
        onOpen={open}
        onClose={() => setDetail(null)}
      />
      {/* 滚到底的哨兵：零高度、不上屏、不给读屏念；进视口就加载下一批（到底后 feed 的 hasMore=false 会停）。 */}
      <div ref={sentinelRef} className="zodiac-hall__sentinel" aria-hidden="true" />
      {/* 点卡片 → 页面级抽屉（不是殿区域里的展开）。骨架：头像 + 标题 + 关闭 + 空内容槽。 */}
      <TaskDetailDrawer detail={detail} resolveText={props.resolveText} onClose={() => setDetail(null)} account={detail === null ? undefined : accounts[detail.workKey]} />
    </div>
  )
}
