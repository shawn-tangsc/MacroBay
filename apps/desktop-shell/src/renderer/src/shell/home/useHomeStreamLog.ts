/**
 * 首页 zsh 区域的数据源：落盘日志分页读口（业务动作与例行行统一保留 24 小时，行数上限业务 5000/例行 500；最近 100 条 + 向下翻更早 100 条）与实时增量。
 *
 * 行按 seq 降序（新→旧，最新在上）；实时新行从顶部进入，滚到底时把更早一页接在下方。
 * 读失败与确实为空分开：失败保留 error 状态，空只由读口返回空数组表示。
 * 并发：所有提交都合并到最新 stateRef.current，并用加载代数丢弃过期响应；loadOlder 失败进入
 * 错误态（保留已读行）并可重试，不用旧数据覆盖 loading/error。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import type { HallLine, HallStreamPage, HallStreamQuery } from '@platform/agent-hall/runtime/hallStreamLog'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'

export type HomeStreamLogState = Readonly<{
  status: 'loading' | 'ready' | 'error'
  lines: readonly HallLine[]
  hasMoreBefore: boolean
  loadingOlder: boolean
  reason?: string
  /** 失败的是向上取更早一页（重试只重取这一页）；首屏失败时缺省。 */
  failedPage?: 'older'
}>

export type HomeStreamLogPorts = Pick<AgentHallLivePorts, 'stream' | 'streamPage' | 'subscribeStream'>

const EMPTY_PAGE: HallStreamPage = Object.freeze({
  lines: Object.freeze([]),
  nextBeforeSeq: null,
  nextAfterSeq: null,
  hasMoreBefore: false,
  hasMoreAfter: false
})

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'load failed'
}

function mergeStreamLines(
  left: readonly HallLine[],
  right: readonly HallLine[]
): readonly HallLine[] {
  // 即使只有一边有行也统一按 seq 降序，绝不原样返回未排序的入参。
  const bySeq = new Map<number, HallLine>()
  for (const line of left) bySeq.set(line.seq, line)
  for (const line of right) bySeq.set(line.seq, line)
  return Object.freeze([...bySeq.values()].sort((a, b) => b.seq - a.seq))
}

function descendingPage(page: HallStreamPage): HallStreamPage {
  return Object.freeze({
    ...page,
    lines: Object.freeze([...page.lines].sort((a, b) => b.seq - a.seq))
  })
}

async function readStreamPage(
  ports: HomeStreamLogPorts,
  query?: HallStreamQuery
): Promise<HallStreamPage> {
  if (ports.streamPage !== undefined) return descendingPage(await ports.streamPage(query))
  // 旧假端口没有分页读口：只保留 stream() 的最近一页，不伪造更早页。
  if (query?.beforeSeq !== undefined || query?.afterSeq !== undefined) return EMPTY_PAGE
  const lines = await ports.stream()
  return descendingPage(Object.freeze({
    lines,
    nextBeforeSeq: null,
    nextAfterSeq: null,
    hasMoreBefore: false,
    hasMoreAfter: false
  }))
}

export function useHomeStreamLog(input: Readonly<{
  ports: HomeStreamLogPorts
  active: boolean
  /** §9.18 服务端按 actorKey 集合过滤（角色卡/lead 含小弟）；undefined＝全部。 */
  actorKeys?: readonly string[]
  /** 实时流水事件到达（用于首页其它读口如 DSH 全天用量同步刷新）。 */
  onStreamEvent?: () => void
}>): Readonly<{
  state: HomeStreamLogState
  loadInitial: () => Promise<void>
  loadOlder: () => void
  retry: () => void
}> {
  const { ports, active } = input
  const actorKeysRef = useRef<readonly string[] | undefined>(input.actorKeys)
  actorKeysRef.current = input.actorKeys
  const actorKeysKey = input.actorKeys === undefined ? '' : [...input.actorKeys].sort().join(',')
  const lastActorKeysKeyRef = useRef(actorKeysKey)
  const withActor = useCallback((query?: HallStreamQuery): HallStreamQuery | undefined => {
    const actorKeys = actorKeysRef.current
    if (actorKeys === undefined) return query
    return { ...(query ?? {}), actorKeys }
  }, [])
  const [state, setState] = useState<HomeStreamLogState>({
    status: 'loading', lines: [], hasMoreBefore: false, loadingOlder: false
  })
  const stateRef = useRef<HomeStreamLogState>(state)
  const olderCursorRef = useRef<number | null>(null)
  const hasMoreBeforeRef = useRef(false)
  const activeRef = useRef(active)
  const onStreamEventRef = useRef(input.onStreamEvent)
  onStreamEventRef.current = input.onStreamEvent
  const mountedRef = useRef(true)
  /** 每次 loadInitial 递增：旧首屏/旧翻页响应回来时若代数已变就丢弃，不覆盖新的 loading/error。 */
  const loadGenerationRef = useRef(0)

  const commit = useCallback((next: HomeStreamLogState): void => {
    stateRef.current = next
    if (mountedRef.current) setState(next)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  /** 实时事件/页签切回：只收集更新行，提交时合并到最新 stateRef.current.lines，不丢并发翻到的更早页。 */
  const pullNewer = useCallback(async (): Promise<void> => {
    const start = stateRef.current
    if (start.status !== 'ready') return
    const generation = loadGenerationRef.current
    try {
      if (ports.streamPage === undefined) {
        const lines = await ports.stream()
        if (!mountedRef.current || generation !== loadGenerationRef.current) return
        const latest = stateRef.current
        if (latest.status !== 'ready') return
        const descending = Object.freeze([...lines].sort((a, b) => b.seq - a.seq))
        commit({ ...latest, status: 'ready', lines: mergeStreamLines(latest.lines, descending), reason: undefined })
        return
      }
      let incoming: readonly HallLine[] = []
      const newest = start.lines[0]?.seq
      if (newest === undefined) {
        const page = await readStreamPage(ports, withActor())
        if (!mountedRef.current || generation !== loadGenerationRef.current) return
        const latest = stateRef.current
        if (latest.status !== 'ready') return
        olderCursorRef.current = page.nextBeforeSeq
        hasMoreBeforeRef.current = page.hasMoreBefore && page.nextBeforeSeq !== null
        commit({
          ...latest,
          status: 'ready',
          lines: mergeStreamLines(latest.lines, page.lines),
          hasMoreBefore: hasMoreBeforeRef.current,
          reason: undefined
        })
        return
      }
      let cursor = newest
      for (let round = 0; round < 100; round += 1) {
        const page = await ports.streamPage(withActor({ afterSeq: cursor }))
        if (!mountedRef.current || generation !== loadGenerationRef.current) return
        if (page.lines.length === 0) break
        incoming = mergeStreamLines(incoming, page.lines)
        if (!page.hasMoreAfter || page.nextAfterSeq === null) break
        cursor = page.nextAfterSeq
      }
      if (incoming.length === 0) return
      const latest = stateRef.current
      if (latest.status !== 'ready') return
      commit({ ...latest, status: 'ready', lines: mergeStreamLines(latest.lines, incoming), reason: undefined })
    } catch {
      // 增量读失败保留已读行；不把读失败伪装成空。
    }
  }, [commit, ports, withActor])

  const loadInitial = useCallback(async (): Promise<void> => {
    const generation = loadGenerationRef.current + 1
    loadGenerationRef.current = generation
    commit({ status: 'loading', lines: [], hasMoreBefore: false, loadingOlder: false })
    try {
      const page = await readStreamPage(ports, withActor())
      if (!mountedRef.current || generation !== loadGenerationRef.current) return
      olderCursorRef.current = page.nextBeforeSeq
      hasMoreBeforeRef.current = page.hasMoreBefore && page.nextBeforeSeq !== null
      commit({
        status: 'ready',
        lines: page.lines,
        hasMoreBefore: hasMoreBeforeRef.current,
        loadingOlder: false
      })
      // 首屏读完到订阅生效之间可能已有新行：补一次增量拉取（只补更新行，不覆盖后续翻页）。
      void pullNewer()
    } catch (error) {
      if (!mountedRef.current || generation !== loadGenerationRef.current) return
      olderCursorRef.current = null
      hasMoreBeforeRef.current = false
      commit({
        status: 'error',
        lines: [],
        hasMoreBefore: false,
        loadingOlder: false,
        reason: errorText(error)
      })
    }
  }, [commit, ports, withActor, pullNewer])

  const fetchOlder = useCallback((cursor: number): void => {
    const generation = loadGenerationRef.current
    commit({
      ...stateRef.current,
      status: 'ready',
      loadingOlder: true,
      reason: undefined,
      failedPage: undefined
    })
    void (async () => {
      try {
        const page = await readStreamPage(ports, withActor({ beforeSeq: cursor }))
        if (!mountedRef.current || generation !== loadGenerationRef.current) return
        const latest = stateRef.current
        olderCursorRef.current = page.nextBeforeSeq
        hasMoreBeforeRef.current = page.hasMoreBefore && page.nextBeforeSeq !== null
        commit({
          ...latest,
          status: 'ready',
          lines: mergeStreamLines(page.lines, latest.lines),
          hasMoreBefore: hasMoreBeforeRef.current,
          loadingOlder: false,
          reason: undefined,
          failedPage: undefined
        })
        // 错误态期间 pullNewer 会因 status !== 'ready' 跳过；重试成功后补拉一次新行。
        void pullNewer()
      } catch (error) {
        if (!mountedRef.current || generation !== loadGenerationRef.current) return
        commit({
          ...stateRef.current,
          status: 'error',
          loadingOlder: false,
          reason: errorText(error),
          failedPage: 'older'
        })
      }
    })()
  }, [commit, ports, withActor, pullNewer])

  const loadOlder = useCallback((): void => {
    const current = stateRef.current
    const cursor = olderCursorRef.current
    if (current.status !== 'ready' || current.loadingOlder || !hasMoreBeforeRef.current || cursor === null) return
    fetchOlder(cursor)
  }, [fetchOlder])

  const retry = useCallback((): void => {
    const current = stateRef.current
    const cursor = olderCursorRef.current
    if (current.failedPage === 'older' && cursor !== null) {
      fetchOlder(cursor)
      return
    }
    void loadInitial()
  }, [fetchOlder, loadInitial])

  // §9.18 角色切换：清掉旧角色游标并按新 actorKeys 重读第一页（不沿用上一角色的分页边界）。
  useEffect(() => {
    if (lastActorKeysKeyRef.current === actorKeysKey) return
    lastActorKeysKeyRef.current = actorKeysKey
    void loadInitial()
  }, [actorKeysKey, loadInitial])

  useEffect(() => {
    const unsubscribe = ports.subscribeStream(() => {
      onStreamEventRef.current?.()
      void pullNewer()
    })
    return unsubscribe
  }, [ports, pullNewer])

  useEffect(() => {
    const wasActive = activeRef.current
    activeRef.current = active
    if (active && !wasActive) void pullNewer()
  }, [active, pullNewer])

  return { state, loadInitial, loadOlder, retry }
}
