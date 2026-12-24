/**
 * 首页 zsh 区域的数据源：24h 落盘日志分页读口（最近 100 条 + 向上翻更早 100 条）与实时增量。
 *
 * 行按 seq 升序（旧→新）；实时新行追加在尾部，向上翻页只在读者滚到顶时取更早一页。
 * 读失败与确实为空分开：失败保留 error 状态，空只由读口返回空数组表示。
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
}>

export type HomeStreamLogPorts = Pick<AgentHallLivePorts, 'stream' | 'streamPage' | 'subscribeStream'>

const EMPTY_PAGE: HallStreamPage = Object.freeze({
  lines: Object.freeze([]),
  nextBeforeSeq: null,
  nextAfterSeq: null,
  hasMoreBefore: false,
  hasMoreAfter: false
})

function mergeStreamLines(
  left: readonly HallLine[],
  right: readonly HallLine[]
): readonly HallLine[] {
  if (left.length === 0) return right
  if (right.length === 0) return left
  const bySeq = new Map<number, HallLine>()
  for (const line of left) bySeq.set(line.seq, line)
  for (const line of right) bySeq.set(line.seq, line)
  return Object.freeze([...bySeq.values()].sort((a, b) => a.seq - b.seq))
}

async function readStreamPage(
  ports: HomeStreamLogPorts,
  query?: HallStreamQuery
): Promise<HallStreamPage> {
  if (ports.streamPage !== undefined) return ports.streamPage(query)
  // 旧假端口没有分页读口：只保留 stream() 的最近一页，不伪造更早页。
  if (query?.beforeSeq !== undefined || query?.afterSeq !== undefined) return EMPTY_PAGE
  const lines = await ports.stream()
  return Object.freeze({
    lines,
    nextBeforeSeq: null,
    nextAfterSeq: null,
    hasMoreBefore: false,
    hasMoreAfter: false
  })
}

export function useHomeStreamLog(input: Readonly<{
  ports: HomeStreamLogPorts
  active: boolean
}>): Readonly<{
  state: HomeStreamLogState
  loadInitial: () => Promise<void>
  loadOlder: () => void
  retry: () => void
}> {
  const { ports, active } = input
  const [state, setState] = useState<HomeStreamLogState>({
    status: 'loading', lines: [], hasMoreBefore: false, loadingOlder: false
  })
  const stateRef = useRef<HomeStreamLogState>(state)
  const olderCursorRef = useRef<number | null>(null)
  const hasMoreBeforeRef = useRef(false)
  const activeRef = useRef(active)
  const mountedRef = useRef(true)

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

  const loadInitial = useCallback(async (): Promise<void> => {
    commit({ status: 'loading', lines: [], hasMoreBefore: false, loadingOlder: false })
    try {
      const page = await readStreamPage(ports)
      if (!mountedRef.current) return
      olderCursorRef.current = page.nextBeforeSeq
      hasMoreBeforeRef.current = page.hasMoreBefore && page.nextBeforeSeq !== null
      commit({
        status: 'ready',
        lines: page.lines,
        hasMoreBefore: hasMoreBeforeRef.current,
        loadingOlder: false
      })
    } catch (error) {
      if (!mountedRef.current) return
      olderCursorRef.current = null
      hasMoreBeforeRef.current = false
      commit({
        status: 'error',
        lines: [],
        hasMoreBefore: false,
        loadingOlder: false,
        reason: error instanceof Error ? error.message : 'load failed'
      })
    }
  }, [commit, ports])

  const retry = useCallback((): void => {
    void loadInitial()
  }, [loadInitial])

  const loadOlder = useCallback((): void => {
    const current = stateRef.current
    const cursor = olderCursorRef.current
    if (current.status !== 'ready' || current.loadingOlder || !hasMoreBeforeRef.current || cursor === null) return
    commit({ ...current, loadingOlder: true })
    void (async () => {
      try {
        const page = await readStreamPage(ports, { beforeSeq: cursor })
        if (!mountedRef.current) return
        const latest = stateRef.current
        olderCursorRef.current = page.nextBeforeSeq
        hasMoreBeforeRef.current = page.hasMoreBefore && page.nextBeforeSeq !== null
        commit({
          ...latest,
          status: 'ready',
          lines: mergeStreamLines(page.lines, latest.lines),
          hasMoreBefore: hasMoreBeforeRef.current,
          loadingOlder: false
        })
      } catch {
        if (!mountedRef.current) return
        commit({ ...stateRef.current, loadingOlder: false })
      }
    })()
  }, [commit, ports])

  /** 实时事件/页签切回：按已加载的最大 seq 取更新行，最多把这一批增量页取完；不重不漏。 */
  const pullNewer = useCallback(async (): Promise<void> => {
    const current = stateRef.current
    if (current.status !== 'ready') return
    try {
      if (ports.streamPage === undefined) {
        const lines = await ports.stream()
        if (!mountedRef.current) return
        commit({ ...stateRef.current, status: 'ready', lines, reason: undefined })
        return
      }
      const newest = current.lines.at(-1)?.seq
      if (newest === undefined) {
        const page = await ports.streamPage()
        if (!mountedRef.current) return
        olderCursorRef.current = page.nextBeforeSeq
        hasMoreBeforeRef.current = page.hasMoreBefore && page.nextBeforeSeq !== null
        commit({
          ...stateRef.current,
          status: 'ready',
          lines: page.lines,
          hasMoreBefore: hasMoreBeforeRef.current,
          reason: undefined
        })
        return
      }
      let merged = current.lines
      let cursor = newest
      for (let round = 0; round < 100; round += 1) {
        const page = await ports.streamPage({ afterSeq: cursor })
        if (!mountedRef.current) return
        if (page.lines.length === 0) break
        merged = mergeStreamLines(merged, page.lines)
        if (!page.hasMoreAfter || page.nextAfterSeq === null) break
        cursor = page.nextAfterSeq
      }
      commit({ ...stateRef.current, status: 'ready', lines: merged, reason: undefined })
    } catch {
      // 增量读失败保留已读行；不把读失败伪装成空。
    }
  }, [commit, ports])

  useEffect(() => {
    const unsubscribe = ports.subscribeStream(() => {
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
