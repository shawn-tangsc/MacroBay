import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import { useWorkLogFeed } from '../../../features/zodiac-hall/useWorkLogFeed'
import type { WorkLogFeedPorts } from '../../../features/zodiac-hall/workLogFeed'
import { createWorkLogFeedPorts, createWorkLogClient } from '../../../shared/ipc/workLogClient'
import type { WorkLogActorStatus } from '../../../../contracts/workLog'
import type { OxDivisionMember } from '../../../../contracts/oxDivision'
import type { WorkLogActivitySnapshot } from '../../../../service/intelligence/store/workLogActivity'
import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'
import { ZodiacHall } from './ZodiacHall'

/**
 * 殿的容器：把三个只读读口接成页面（列表增量、状态条、活动条、抽屉详情）。
 *
 * 「读者已往下滚，就不许把视口顶走」在这里落：新行进来时只更新列表数据，不碰 `scrollTop`；
 * 同时按「比上次看到的最大 seq 多几条」浮一条可点的提示。点它才滚回顶部并把计数清零。
 */
export type ZodiacHallContainerProps = Readonly<{
  ports?: WorkLogFeedPorts & Readonly<{ statusSummary?: () => Promise<readonly WorkLogActorStatus[]> }>
  detailOf?: (workKey: string) => Promise<WorkLogDetail>
  resolveText: (key: string, params?: Record<string, string | number>) => string
  /** 不传就用平台时钟格式（今天只给时间、跨天给日期+时间）。 */
  timeOf?: (iso: string) => string
  duty?: Readonly<{ today: number; lastAt: string | null; failed: number }> | null
  /** 丑牛带的小弟（还没实体时是空组；分组与组长由创建入口自动带上）。 */
  divisionMembers?: readonly OxDivisionMember[]
}>

function defaultPorts() {
  const client = createWorkLogClient()
  return { ...createWorkLogFeedPorts(client), statusSummary: client.statusSummary, detailOf: client.detail }
}

export function ZodiacHallContainer(props: ZodiacHallContainerProps): ReactElement {
  const ports = useMemo(() => props.ports ?? defaultPorts(), [props.ports])
  const timeZone = useShellTimeZone()
  const timeOf = props.timeOf ?? ((iso: string) => formatShellClock(iso, { timeZone }) ?? '')
  const feed = useWorkLogFeed({ ports })
  const [actors, setActors] = useState<readonly WorkLogActorStatus[]>([])
  const [activitySnapshot, setActivitySnapshot] = useState<WorkLogActivitySnapshot | null>(null)
  const [detail, setDetail] = useState<WorkLogDetail | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const seenMaxSeq = useRef(0)
  const [newCount, setNewCount] = useState(0)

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

  const open = useCallback((workKey: string) => {
    const loader = props.detailOf ?? (ports as { detailOf?: (key: string) => Promise<WorkLogDetail> }).detailOf
    void loader?.(workKey).then((next) => setDetail(next)).catch(() => setDetail(null))
  }, [props.detailOf, ports])

  return (
    <div ref={listRef} className="zodiac-hall__scroll">
      <ZodiacHall
        feed={{ ...feed, pendingNewRecords: feed.unreadable ? feed.pendingNewRecords : newCount }}
        actors={actors}
        activity={activitySnapshot}
        duty={props.duty ?? null}
        detail={detail}
        timeOf={timeOf}
        resolveText={props.resolveText}
        onRetry={feed.retry}
        onLoadNewer={jumpToLatest}
        onLoadEarlier={() => undefined}
        divisionMembers={props.divisionMembers ?? []}
        onOpen={open}
        onClose={() => setDetail(null)}
      />
    </div>
  )
}
