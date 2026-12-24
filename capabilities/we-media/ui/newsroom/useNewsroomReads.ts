import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { CandidateDirectStartResult, NewsroomReadClient } from '../read/newsroomReadClient'
import {
  defaultSelectionOf,
  postDetailFromSource,
  type CandidateDetailState,
  type CandidatePoolState,
  type NewsroomBoardRow,
  type NewsroomBoardState,
  type NewsroomListState,
  type NewsroomPoolKind,
  type NewsroomPostDetail,
  type NewsroomRuntimeView,
  type NewsroomWorkLogState,
  type NewsroomSelection,
  type PostDetailView
} from './newsroomModel'
import { useNewsroomActive } from './newsroomMotion'

export type NewsroomReads = Readonly<{
  active: boolean
  board: NewsroomBoardState
  runtime: NewsroomRuntimeView
  workLogs: NewsroomWorkLogState
  selection: NewsroomSelection
  detail: PostDetailView
  writing: NewsroomListState
  published: NewsroomListState
  selectedId?: string
  onSelectWriting: (row: NewsroomBoardRow) => void
  onSelectPublished: (row: NewsroomBoardRow) => void
  onSelectRealCandidate: (pool: NewsroomPoolKind, index: number, id: string) => void
  candidatePools: Readonly<{ material: CandidatePoolState; view: CandidatePoolState }>
  candidateDetail: CandidateDetailState
  retryCandidatePool: (pool: NewsroomPoolKind) => void
  retryCandidateDetail: () => void
  retryBoard: () => void
  retryDetail: () => void
  retryRuntime: () => void
  retryWorkLogs: () => void
  /** §9.12 候选卡右键点名直起单（只调 preload 新方法）。 */
  startCandidateDirect: (candidateId: string) => Promise<CandidateDirectStartResult>
  refreshCandidatePools: () => void
  refreshNewsroomAfterStart: () => void
}>

function boardErrorOf(): NewsroomBoardState { return { state: 'error' } }
function runtimeOf(orders: readonly { workKey: string; occurredAt: string; title?: string; currentStep?: { index: number; name: string }; payloadUnavailable?: true }[]): NewsroomRuntimeView {
  if (orders.length === 0) return { state: 'idle' }
  return { state: 'running', count: orders.length, latest: orders[0]! }
}

/** 殿事件突发合并窗口：同一批事件只重读一次（不轮询、不加周期定时器）。 */
export const NEWSROOM_REFRESH_DEBOUNCE_MS = 200

/**
 * 新闻编辑部读口编排（一处取数，三块共用）：列表 / 详情 / 运行单各自加载、错误与重试；
 * 挂载读一次、页面从隐藏恢复读一次、手动重试；另订阅殿的真实新增/活动事件与窗口焦点/
 * 可见性恢复，收到后合并防抖重读运行态、发帖列表与候选池。不轮询、不加周期定时器；
 * 页签不活动/卸载时事件到达不重读（未激活即清合并窗口）。
 */
export function useNewsroomReads(client: NewsroomReadClient): NewsroomReads {
  const active = useNewsroomActive()
  const language = useShellLanguage()
  const [board, setBoard] = useState<NewsroomBoardState>({ state: 'loading' })
  const [runtime, setRuntime] = useState<NewsroomRuntimeView>({ state: 'loading' })
  const [workLogs, setWorkLogs] = useState<NewsroomWorkLogState>({ state: 'loading' })
  const [selection, setSelection] = useState<NewsroomSelection>({ kind: 'none' })
  const [detail, setDetail] = useState<PostDetailView>({ state: 'loading' })
  const [boardReload, setBoardReload] = useState(0)
  const [runtimeReload, setRuntimeReload] = useState(0)
  const [workLogsReload, setWorkLogsReload] = useState(0)
  const [detailReload, setDetailReload] = useState(0)
  const [candidateDetailReload, setCandidateDetailReload] = useState(0)
  const [listEpoch, setListEpoch] = useState(0)
  const [candidateReload, setCandidateReload] = useState<Readonly<{ material: number; view: number }>>({ material: 0, view: 0 })
  const [candidateMaterial, setCandidateMaterial] = useState<CandidatePoolState>({ state: 'loading' })
  const [candidateView, setCandidateView] = useState<CandidatePoolState>({ state: 'loading' })
  const [candidateDetail, setCandidateDetail] = useState<CandidateDetailState>({ state: 'empty' })
  const wasActiveRef = useRef(active)
  const activeRef = useRef(active)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const candidateDetailRequestRef = useRef(0)
  const boardRef = useRef<NewsroomBoardState>({ state: 'loading' })

  useEffect(() => { boardRef.current = board }, [board])

  useEffect(() => {
    activeRef.current = active
    if (!active && refreshTimerRef.current !== null) {
      clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
    }
  }, [active])

  const reloadAll = useCallback((): void => {
    setBoardReload((value) => value + 1)
    setRuntimeReload((value) => value + 1)
    setWorkLogsReload((value) => value + 1)
    setCandidateReload((value) => ({ material: value.material + 1, view: value.view + 1 }))
  }, [])

  /** 合并短窗口里的多次事件/焦点：只重读一次；未激活直接忽略，已有窗口被清。 */
  const scheduleRefresh = useCallback((): void => {
    if (!activeRef.current) return
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      if (!activeRef.current) return
      reloadAll()
    }, NEWSROOM_REFRESH_DEBOUNCE_MS)
  }, [reloadAll])

  useEffect(() => {
    const subscribe = client.subscribeEvents
    if (subscribe === undefined) return undefined
    return subscribe(() => scheduleRefresh())
  }, [client, scheduleRefresh])

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const onFocus = (): void => { scheduleRefresh() }
    const onVisibility = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') scheduleRefresh()
    }
    window.addEventListener('focus', onFocus)
    document?.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', onFocus)
      document?.removeEventListener('visibilitychange', onVisibility)
    }
  }, [scheduleRefresh])

  useEffect(() => () => {
    if (refreshTimerRef.current !== null) {
      clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (wasActiveRef.current === active) return
    wasActiveRef.current = active
    if (!active) return
    reloadAll()
  }, [active, reloadAll])

  useEffect(() => {
    let alive = true
    setBoard({ state: 'loading' })
    void client.listBoard().then((result) => {
      if (!alive) return
      if (result.state === 'unavailable') {
        setBoard(boardErrorOf())
        setSelection({ kind: 'none' })
        return
      }
      setBoard({ state: 'ready', rows: result.rows, counts: result.counts })
      setListEpoch((value) => value + 1)
    }).catch(() => {
      if (!alive) return
      setBoard(boardErrorOf())
      setSelection({ kind: 'none' })
    })
    return () => { alive = false }
  }, [client, boardReload])

  useEffect(() => {
    let alive = true
    setRuntime({ state: 'loading' })
    void client.listRuntime().then((result) => {
      if (!alive) return
      setRuntime(result.state === 'unavailable' ? { state: 'unavailable' } : runtimeOf(result.orders))
    }).catch(() => { if (alive) setRuntime({ state: 'unavailable' }) })
    return () => { alive = false }
  }, [client, runtimeReload])

  useEffect(() => {
    let alive = true
    if (client.listWorkLogs === undefined) {
      setWorkLogs({ state: 'error' })
      return undefined
    }
    setWorkLogs({ state: 'loading' })
    void client.listWorkLogs(language).then((result) => {
      if (!alive) return
      setWorkLogs(result.state === 'unavailable'
        ? { state: 'error' }
        : { state: 'ready', rows: result.items })
    }).catch(() => { if (alive) setWorkLogs({ state: 'error' }) })
    return () => { alive = false }
  }, [client, language, workLogsReload])

  const loadCandidatePool = useCallback((pool: NewsroomPoolKind, aliveRef: { alive: boolean }): void => {
    const setter = pool === 'material' ? setCandidateMaterial : setCandidateView
    if (client.candidateBoard === undefined) {
      setter({ state: 'error' })
      return
    }
    setter({ state: 'loading' })
    void client.candidateBoard({ pool }).then((result) => {
      if (!aliveRef.alive) return
      if (result.state === 'unavailable') {
        setter({ state: 'error' })
        return
      }
      const data = result.board.pools[pool]
      setter({ state: 'real', items: data.items, counts: data.counts })
    }).catch(() => { if (aliveRef.alive) setter({ state: 'error' }) })
  }, [client])

  useEffect(() => {
    const ref = { alive: true }
    loadCandidatePool('material', ref)
    return () => { ref.alive = false }
  }, [loadCandidatePool, candidateReload.material])

  useEffect(() => {
    const ref = { alive: true }
    loadCandidatePool('view', ref)
    return () => { ref.alive = false }
  }, [loadCandidatePool, candidateReload.view])

  /**
   * 候选池刷新/切换后校验选中：选中必须在 read 的 items 里；loading/error 不清（读不到不等于没有）。
   * 离开池就清选中并落回默认选中（最新已发或空态），旧详情一起清掉，不留在旧内容上。
   */
  useEffect(() => {
    if (selection.kind !== 'candidate') return
    const poolState = selection.pool === 'material' ? candidateMaterial : candidateView
    if (poolState.state === 'loading' || poolState.state === 'error') return
    const clear = (): void => {
      candidateDetailRequestRef.current += 1
      setCandidateDetail({ state: 'empty' })
      setSelection(defaultSelectionOf(board.state === 'ready' ? board.rows : []))
    }
    if (poolState.state === 'real') {
      const currentIndex = poolState.items.findIndex((item) => item.id === selection.id)
      if (currentIndex < 0) {
        clear()
        return
      }
      // 仍在池里但排序变化（新候选入池/旧候选离池）：下标同步到当前项，详情编号与卡片编号一致。
      if (currentIndex !== selection.index) setSelection({ ...selection, index: currentIndex })
      return
    }
  }, [selection, candidateMaterial, candidateView, board])

  useEffect(() => {
    const requestId = candidateDetailRequestRef.current + 1
    candidateDetailRequestRef.current = requestId
    if (selection.kind !== 'candidate') {
      setCandidateDetail({ state: 'empty' })
      return undefined
    }
    if (client.candidateDetail === undefined) {
      setCandidateDetail({ state: 'error' })
      return undefined
    }
    let alive = true
    setCandidateDetail({ state: 'loading' })
    void client.candidateDetail(selection.id).then((result) => {
      if (!alive || candidateDetailRequestRef.current !== requestId) return
      if (result.state === 'unavailable' || result.candidate === null) {
        setCandidateDetail({ state: 'error' })
        return
      }
      setCandidateDetail({ state: 'real', candidate: result.candidate })
    }).catch(() => { if (alive && candidateDetailRequestRef.current === requestId) setCandidateDetail({ state: 'error' }) })
    return () => { alive = false }
  }, [client, selection, candidateDetailReload])

  useEffect(() => {
    if (board.state === 'error') {
      setSelection((previous) => previous.kind === 'none' ? previous : { kind: 'none' })
      return
    }
    if (board.state !== 'ready') return
    setSelection((previous) => {
      if (previous.kind === 'candidate') return previous
      if (previous.kind !== 'none') {
        const wanted = previous.kind === 'writing' ? 'drafting' : 'published'
        if (board.rows.some((row) => row.postId === previous.id && row.boardState === wanted)) return previous
      }
      return defaultSelectionOf(board.rows)
    })
  }, [board])

  useEffect(() => {
    if (board.state === 'loading') {
      setDetail({ state: 'loading' })
      return undefined
    }
    if (board.state === 'error') {
      setDetail({ state: 'board-unavailable' })
      return undefined
    }
    if (selection.kind === 'none') {
      setDetail({ state: 'empty' })
      return undefined
    }
    if (selection.kind === 'candidate') {
      setDetail({ state: 'empty' })
      return undefined
    }
    let alive = true
    setDetail({ state: 'loading' })
    void client.postDetail(selection.id).then((source) => {
      if (!alive) return
      if (source === null) {
        setDetail({ state: 'error' })
        return
      }
      const row = boardRef.current.state === 'ready'
        ? boardRef.current.rows.find((entry) => entry.postId === selection.id)
        : undefined
      const mapped = postDetailFromSource(source, row?.updatedAt ?? '')
      if (mapped === undefined) {
        setDetail({ state: 'error' })
        return
      }
      setDetail({ state: 'post', post: mapped })
    }).catch(() => { if (alive) setDetail({ state: 'error' }) })
    return () => { alive = false }
  }, [client, selection, detailReload, listEpoch, board.state])

  const onSelectWriting = useCallback((row: NewsroomBoardRow): void => {
    setSelection({ kind: 'writing', id: row.postId })
  }, [])
  const onSelectPublished = useCallback((row: NewsroomBoardRow): void => {
    setSelection({ kind: 'published', id: row.postId })
  }, [])
  const onSelectRealCandidate = useCallback((pool: NewsroomPoolKind, index: number, id: string): void => {
    setSelection({ kind: 'candidate', pool, index, id })
  }, [])
  const retryBoard = useCallback((): void => {
    setBoardReload((value) => value + 1)
    setRuntimeReload((value) => value + 1)
  }, [])
  const retryDetail = useCallback((): void => { setDetailReload((value) => value + 1) }, [])
  const retryRuntime = useCallback((): void => { setRuntimeReload((value) => value + 1) }, [])
  const retryWorkLogs = useCallback((): void => { setWorkLogsReload((value) => value + 1) }, [])
  const retryCandidatePool = useCallback((pool: NewsroomPoolKind): void => {
    setCandidateReload((value) => ({ ...value, [pool]: value[pool] + 1 }))
  }, [])
  const retryCandidateDetail = useCallback((): void => { setCandidateDetailReload((value) => value + 1) }, [])
  const refreshCandidatePools = useCallback((): void => {
    setCandidateReload((value) => ({ material: value.material + 1, view: value.view + 1 }))
  }, [])
  const refreshNewsroomAfterStart = useCallback((): void => { reloadAll() }, [reloadAll])
  const startCandidateDirect = useCallback(async (candidateId: string): Promise<CandidateDirectStartResult> => {
    const send = client.postGenerationCandidate
    if (send === undefined) return Object.freeze({ ok: false, code: 'not-wired', detail: 'bridge-missing' })
    try {
      return await send(candidateId)
    } catch {
      return Object.freeze({ ok: false, code: 'failed' })
    }
  }, [client])

  const writing: NewsroomListState = useMemo(() => {
    if (board.state === 'loading') return { state: 'loading' }
    if (board.state === 'error') return { state: 'error' }
    return { state: 'ready', rows: board.rows.filter((row) => row.boardState === 'drafting') }
  }, [board])
  const published: NewsroomListState = useMemo(() => {
    if (board.state === 'loading') return { state: 'loading' }
    if (board.state === 'error') return { state: 'error' }
    return { state: 'ready', rows: board.rows.filter((row) => row.boardState === 'published') }
  }, [board])

  const selectedId = selection.kind === 'writing' || selection.kind === 'published' ? selection.id : undefined
  return Object.freeze({
    active,
    board,
    runtime,
    workLogs,
    selection,
    detail,
    writing,
    published,
    ...(selectedId === undefined ? {} : { selectedId }),
    onSelectWriting,
    onSelectPublished,
    onSelectRealCandidate,
    candidatePools: Object.freeze({ material: candidateMaterial, view: candidateView }),
    candidateDetail,
    retryCandidatePool,
    retryCandidateDetail,
    retryBoard,
    retryDetail,
    retryRuntime,
    retryWorkLogs,
    startCandidateDirect,
    refreshCandidatePools,
    refreshNewsroomAfterStart
  })
}
