import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { CandidateDirectStartResult, NewsroomReadClient } from '../read/newsroomReadClient'
import type { CandidatePoolDeleteResult } from '../../contracts/candidateWrite'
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
import { useNewsroomPostSend, type NewsroomPostSend } from './useNewsroomPostSend'
import { deleteCandidateOf, startCandidateDirectOf } from './newsroomCandidateActions'
import {
  boardHasData, boardListOf, boardOnFailure, boardOnResult, candidateDetailOnFailure, candidateDetailOnResult,
  poolHasData, poolOnFailure, poolOnResult, postDetailOnFailure, postDetailOnResult,
  runtimeOnFailure, runtimeOnResult, selectedCandidateRowKeyOf, selectedPostRowKeyOf,
  workLogsHasData, workLogsOnFailure, workLogsOnResult
} from './newsroomReadState'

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
  /** §9.53 候选卡右键删除（只调 preload 新方法）。 */
  deleteCandidate: (candidateId: string) => Promise<CandidatePoolDeleteResult>
  refreshCandidatePools: () => void
  refreshNewsroomAfterStart: () => void
}> & NewsroomPostSend

function boardErrorOf(): NewsroomBoardState { return { state: 'error' } }
function runtimeOf(orders: readonly { workKey: string; occurredAt: string; title?: string; currentStep?: { index: number; name: string }; payloadUnavailable?: true }[]): NewsroomRuntimeView {
  if (orders.length === 0) return { state: 'idle' }
  return { state: 'running', count: orders.length, latest: orders[0]! }
}

/** 殿事件突发合并窗口：同一批事件只重读一次（不轮询、不加周期定时器）。 */
export const NEWSROOM_REFRESH_DEBOUNCE_MS = 200

type ReloadTick = Readonly<{ seq: number; silent: boolean; tracked: boolean; gen: number }>
const INITIAL_RELOAD: ReloadTick = Object.freeze({ seq: 0, silent: false, tracked: false, gen: 0 })
const tickOf = (value: ReloadTick, silent: boolean, tracked = false, gen = 0): ReloadTick => ({ seq: value.seq + 1, silent, tracked, gen })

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
  const [boardReload, setBoardReload] = useState<ReloadTick>(INITIAL_RELOAD)
  const [runtimeReload, setRuntimeReload] = useState<ReloadTick>(INITIAL_RELOAD)
  const [workLogsReload, setWorkLogsReload] = useState<ReloadTick>(INITIAL_RELOAD)
  const [detailReload, setDetailReload] = useState(0)
  const [candidateDetailReload, setCandidateDetailReload] = useState(0)
  const [listEpoch, setListEpoch] = useState(0)
  const [candidateReload, setCandidateReload] = useState<Readonly<{ material: ReloadTick; view: ReloadTick }>>({
    material: INITIAL_RELOAD, view: INITIAL_RELOAD
  })
  const [candidateMaterial, setCandidateMaterial] = useState<CandidatePoolState>({ state: 'loading' })
  const [candidateView, setCandidateView] = useState<CandidatePoolState>({ state: 'loading' })
  // 初态是 loading（门禁 check-async-initial-state）：未选中任何候选前不先画终态；选中后才落 empty/loading/real。
  const [candidateDetail, setCandidateDetail] = useState<CandidateDetailState>({ state: 'loading' })
  const wasActiveRef = useRef(active)
  const activeRef = useRef(active)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const candidateDetailRequestRef = useRef(0)
  const boardRef = useRef<NewsroomBoardState>({ state: 'loading' })
  const refreshPartsRef = useRef(0)
  const refreshInFlightRef = useRef(false)
  const refreshTrailingRef = useRef(false)
  const refreshGenRef = useRef(0)

  useEffect(() => { boardRef.current = board }, [board])

  useEffect(() => {
    activeRef.current = active
    if (!active && refreshTimerRef.current !== null) {
      clearTimeout(refreshTimerRef.current)
      refreshTimerRef.current = null
    }
  }, [active])

  const REFRESH_PARTS = 5
  /** silent=true：已有数据后的后台刷新，保留当前内容/选中，不进入 loading；首次加载与错误重试用 silent=false。 */
  const reloadAll = useCallback((silent: boolean, tracked = false, gen = 0): void => {
    const bump = (value: ReloadTick): ReloadTick => tickOf(value, silent, tracked, gen)
    setBoardReload(bump)
    setRuntimeReload(bump)
    setWorkLogsReload(bump)
    setCandidateReload((value) => ({ material: bump(value.material), view: bump(value.view) }))
  }, [])

  /** 一次刷新回来前不并发：新事件只记一个尾随，回来后最多补一次；只认同轮 5 部分，跨代/单独刷池不计。 */
  const finishRefreshPart = useCallback((gen: number): void => {
    if (!refreshInFlightRef.current || refreshGenRef.current !== gen) return
    refreshPartsRef.current -= 1
    if (refreshPartsRef.current > 0) return
    refreshInFlightRef.current = false
    if (!refreshTrailingRef.current) return
    refreshTrailingRef.current = false
    refreshInFlightRef.current = true
    refreshPartsRef.current = 5
    refreshGenRef.current += 1
    reloadAll(true, true, refreshGenRef.current)
  }, [reloadAll])

  const startSilentRefresh = useCallback((): void => {
    if (refreshInFlightRef.current) {
      refreshTrailingRef.current = true
      return
    }
    refreshInFlightRef.current = true
    refreshPartsRef.current = 5
    refreshGenRef.current += 1
    reloadAll(true, true, refreshGenRef.current)
  }, [reloadAll])

  const postSend = useNewsroomPostSend(client, startSilentRefresh)

  /** 合并短窗口里的多次事件/焦点：只重读一次；未激活直接忽略，已有窗口被清。 */
  const scheduleRefresh = useCallback((): void => {
    if (!activeRef.current) return
    if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      if (!activeRef.current) return
      startSilentRefresh()
    }, NEWSROOM_REFRESH_DEBOUNCE_MS)
  }, [startSilentRefresh])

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
    startSilentRefresh()
  }, [active, startSilentRefresh])

  useEffect(() => {
    let alive = true
    const silent = boardReload.silent
    // 只有尚无内容且不是后台静默刷新时才显示 loading；已有数据后的刷新/重试都保持当前内容不动。
    setBoard((previous) => silent || boardHasData(previous) || previous.state === 'loading'
      ? previous
      : { state: 'loading' })
    const fail = (): void => {
      if (!alive) return
      const current = boardRef.current
      const next = boardOnFailure(current)
      if (next === current) return
      setBoard(next)
      if (next.state === 'error') {
        setSelection((previous) => previous.kind === 'none' ? previous : { kind: 'none' })
      }
    }
    void client.listBoard().then((result) => {
      if (!alive) return
      if (result.state === 'unavailable') { fail(); return }
      const merged = boardOnResult(boardRef.current, result.rows, result.counts)
      if (merged.state !== boardRef.current) setBoard(merged.state)
      if (merged.dataChanged) setListEpoch((value) => value + 1)
    }).catch(fail).finally(() => { if (boardReload.tracked) finishRefreshPart(boardReload.gen) })
    return () => { alive = false }
  }, [client, boardReload, finishRefreshPart])

  useEffect(() => {
    let alive = true
    const silent = runtimeReload.silent
    // 运行态读不到不是「有数据」：retry 显示 loading；后台静默刷新保持当前状态不闪 loading。
    setRuntime((previous) => silent || previous.state === 'idle' || previous.state === 'running' || previous.state === 'loading'
      ? previous
      : { state: 'loading' })
    // 读失败显示现有 unavailable（不保留旧运行中冒充当前），但仍不进入 loading。
    const fail = (): void => {
      if (!alive) return
      setRuntime((previous) => runtimeOnFailure(previous))
    }
    void client.listRuntime().then((result) => {
      if (!alive) return
      const next: NewsroomRuntimeView = result.state === 'unavailable' ? { state: 'unavailable' } : runtimeOf(result.orders)
      setRuntime((previous) => runtimeOnResult(previous, next))
    }).catch(fail).finally(() => { if (runtimeReload.tracked) finishRefreshPart(runtimeReload.gen) })
    return () => { alive = false }
  }, [client, runtimeReload, finishRefreshPart])

  useEffect(() => {
    let alive = true
    const silent = workLogsReload.silent
    if (client.listWorkLogs === undefined) {
      setWorkLogs((previous) => previous.state === 'error' ? previous : { state: 'error' })
      if (workLogsReload.tracked) finishRefreshPart(workLogsReload.gen)
      return undefined
    }
    setWorkLogs((previous) => silent || workLogsHasData(previous) || previous.state === 'loading'
      ? previous
      : { state: 'loading' })
    const fail = (): void => {
      if (!alive) return
      setWorkLogs((previous) => workLogsOnFailure(previous))
    }
    void client.listWorkLogs(language).then((result) => {
      if (!alive) return
      if (result.state === 'unavailable') { fail(); return }
      setWorkLogs((previous) => workLogsOnResult(previous, result.items))
    }).catch(fail).finally(() => { if (workLogsReload.tracked) finishRefreshPart(workLogsReload.gen) })
    return () => { alive = false }
  }, [client, language, workLogsReload, finishRefreshPart])

  const loadCandidatePool = useCallback((pool: NewsroomPoolKind, aliveRef: { alive: boolean }, tick: ReloadTick): void => {
    const setter = pool === 'material' ? setCandidateMaterial : setCandidateView
    if (client.candidateBoard === undefined) {
      setter((previous) => previous.state === 'error' ? previous : { state: 'error' })
      if (tick.tracked) finishRefreshPart(tick.gen)
      return
    }
    setter((previous) => tick.silent || poolHasData(previous) || previous.state === 'loading'
      ? previous
      : { state: 'loading' })
    const fail = (): void => {
      if (!aliveRef.alive) return
      setter((previous) => poolOnFailure(previous))
    }
    void client.candidateBoard({ pool }).then((result) => {
      if (!aliveRef.alive) return
      if (result.state === 'unavailable') { fail(); return }
      const data = result.board.pools[pool]
      setter((previous) => poolOnResult(previous, data.items, data.counts))
    }).catch(fail).finally(() => { if (tick.tracked) finishRefreshPart(tick.gen) })
  }, [client, finishRefreshPart])

  useEffect(() => {
    const ref = { alive: true }
    loadCandidatePool('material', ref, candidateReload.material)
    return () => { ref.alive = false }
  }, [loadCandidatePool, candidateReload.material])

  useEffect(() => {
    const ref = { alive: true }
    loadCandidatePool('view', ref, candidateReload.view)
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

  const selectedCandidateId = selection.kind === 'candidate' ? selection.id : undefined
  const selectedCandidatePool = selection.kind === 'candidate'
    ? (selection.pool === 'material' ? candidateMaterial : candidateView)
    : undefined
  const selectedCandidateRow = selectedCandidateId !== undefined && selectedCandidatePool?.state === 'real'
    ? selectedCandidatePool.items.find((item) => item.id === selectedCandidateId)
    : undefined
  const selectedCandidateSignature = selectedCandidateRow === undefined ? '' : selectedCandidateRowKeyOf(selectedCandidateRow)
  useEffect(() => {
    const requestId = candidateDetailRequestRef.current + 1
    candidateDetailRequestRef.current = requestId
    if (selectedCandidateId === undefined) {
      setCandidateDetail((previous) => previous.state === 'empty' ? previous : { state: 'empty' })
      return undefined
    }
    if (client.candidateDetail === undefined) {
      setCandidateDetail((previous) => previous.state === 'error' ? previous : { state: 'error' })
      return undefined
    }
    let alive = true
    setCandidateDetail((previous) => previous.state === 'real' && previous.candidate.id === selectedCandidateId
      ? previous
      : { state: 'loading' })
    const fail = (): void => {
      if (!alive || candidateDetailRequestRef.current !== requestId) return
      setCandidateDetail((previous) => candidateDetailOnFailure(previous, selectedCandidateId))
    }
    void client.candidateDetail(selectedCandidateId).then((result) => {
      if (!alive || candidateDetailRequestRef.current !== requestId) return
      if (result.state !== 'available' || result.candidate === null) { fail(); return }
      const candidate = result.candidate
      setCandidateDetail((previous) => candidateDetailOnResult(previous, candidate))
    }).catch(fail)
    return () => { alive = false }
  }, [client, selectedCandidateId, selectedCandidateSignature, candidateDetailReload])

  useEffect(() => {
    if (board.state === 'error') {
      setSelection((previous) => previous.kind === 'none' ? previous : { kind: 'none' })
      return
    }
    if (board.state !== 'ready') return
    setSelection((previous) => {
      if (previous.kind === 'candidate') return previous
      if (previous.kind !== 'none') {
        const keep = board.rows.some((row) => row.postId === previous.id
          && (previous.kind === 'writing' ? row.boardState === 'drafting' : row.boardState === 'ready' || row.boardState === 'published'))
        if (keep) return previous
      }
      return defaultSelectionOf(board.rows)
    })
  }, [board])

  const selectedPostRow = (selection.kind === 'writing' || selection.kind === 'published')
    && board.state === 'ready'
    ? board.rows.find((entry) => entry.postId === selection.id)
    : undefined
  const selectedPostSignature = selectedPostRow === undefined ? '' : selectedPostRowKeyOf(selectedPostRow)
  useEffect(() => {
    if (board.state === 'loading') {
      setDetail((previous) => previous.state === 'loading' ? previous : { state: 'loading' })
      return undefined
    }
    if (board.state === 'error') {
      setDetail((previous) => previous.state === 'board-unavailable' ? previous : { state: 'board-unavailable' })
      return undefined
    }
    if (selection.kind === 'none') {
      setDetail((previous) => previous.state === 'empty' ? previous : { state: 'empty' })
      return undefined
    }
    if (selection.kind === 'candidate') {
      setDetail((previous) => previous.state === 'empty' ? previous : { state: 'empty' })
      return undefined
    }
    const selectedPostId = selection.id
    let alive = true
    // 同一篇已有详情：后台刷新不置 loading；只有选中变化/首次/错误重试才进加载态。
    setDetail((previous) => previous.state === 'post' && previous.post.id === selectedPostId
      ? previous
      : { state: 'loading' })
    const fail = (): void => {
      if (!alive) return
      setDetail((previous) => postDetailOnFailure(previous, selectedPostId))
    }
    void client.postDetail(selectedPostId).then((source) => {
      if (!alive) return
      if (source === null) { fail(); return }
      const row = boardRef.current.state === 'ready'
        ? boardRef.current.rows.find((entry) => entry.postId === selectedPostId)
        : undefined
      const mapped = postDetailFromSource(source, row?.updatedAt ?? '')
      if (mapped === undefined) { fail(); return }
      setDetail((previous) => postDetailOnResult(previous, mapped))
    }).catch(fail)
    return () => { alive = false }
  }, [client, selection, detailReload, board.state, selectedPostSignature])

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
    const bump = (value: ReloadTick): ReloadTick => tickOf(value, false)
    setBoardReload(bump)
    setRuntimeReload(bump)
  }, [])
  const retryDetail = useCallback((): void => { setDetailReload((value) => value + 1) }, [])
  const retryRuntime = useCallback((): void => {
    setRuntimeReload((value) => tickOf(value, false))
  }, [])
  const retryWorkLogs = useCallback((): void => {
    setWorkLogsReload((value) => tickOf(value, false))
  }, [])
  const retryCandidatePool = useCallback((pool: NewsroomPoolKind): void => {
    setCandidateReload((value) => ({ ...value, [pool]: tickOf(value[pool], false) }))
  }, [])
  const retryCandidateDetail = useCallback((): void => { setCandidateDetailReload((value) => value + 1) }, [])
  const refreshCandidatePools = useCallback((): void => {
    setCandidateReload((value) => ({
      material: tickOf(value.material, true),
      view: tickOf(value.view, true)
    }))
  }, [])
  const refreshNewsroomAfterStart = useCallback((): void => { startSilentRefresh() }, [startSilentRefresh])
  const startCandidateDirect = useCallback((candidateId: string) => startCandidateDirectOf(client, candidateId), [client])
  const deleteCandidate = useCallback((candidateId: string) => deleteCandidateOf(client, candidateId), [client])

  const writing: NewsroomListState = useMemo(() => boardListOf(board, 'writing'), [board])
  const published: NewsroomListState = useMemo(() => boardListOf(board, 'posts'), [board])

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
    ...postSend,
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
    deleteCandidate,
    refreshCandidatePools,
    refreshNewsroomAfterStart
  })
}
