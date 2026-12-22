import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { NewsroomReadClient } from '../read/newsroomReadClient'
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
  type NewsroomSelection,
  type PostDetailView
} from './newsroomModel'
import { useNewsroomActive } from './newsroomMotion'

export type NewsroomReads = Readonly<{
  active: boolean
  board: NewsroomBoardState
  runtime: NewsroomRuntimeView
  selection: NewsroomSelection
  detail: PostDetailView
  writing: NewsroomListState
  published: NewsroomListState
  selectedId?: string
  onSelectWriting: (row: NewsroomBoardRow) => void
  onSelectPublished: (row: NewsroomBoardRow) => void
  onSelectCandidate: (pool: NewsroomPoolKind, index: number) => void
  onSelectRealCandidate: (pool: NewsroomPoolKind, index: number, id: string) => void
  candidatePools: Readonly<{ material: CandidatePoolState; view: CandidatePoolState }>
  candidateDetail: CandidateDetailState
  retryCandidatePool: (pool: NewsroomPoolKind) => void
  retryCandidateDetail: () => void
  retryBoard: () => void
  retryDetail: () => void
  retryRuntime: () => void
}>

function boardErrorOf(): NewsroomBoardState { return { state: 'error' } }
function runtimeOf(orders: readonly { workKey: string; occurredAt: string; title?: string; currentStep?: { index: number; name: string }; stepData?: string; payloadUnavailable?: true }[]): NewsroomRuntimeView {
  if (orders.length === 0) return { state: 'idle' }
  return { state: 'running', count: orders.length, latest: orders[0]! }
}

/**
 * 新闻编辑部读口编排（一处取数，三块共用）：列表 / 详情 / 运行单各自加载、错误与重试；
 * 挂载读一次、页面从隐藏恢复读一次、手动重试；不轮询、不加本地定时器。
 */
export function useNewsroomReads(client: NewsroomReadClient): NewsroomReads {
  const active = useNewsroomActive()
  const [board, setBoard] = useState<NewsroomBoardState>({ state: 'loading' })
  const [runtime, setRuntime] = useState<NewsroomRuntimeView>({ state: 'loading' })
  const [selection, setSelection] = useState<NewsroomSelection>({ kind: 'none' })
  const [detail, setDetail] = useState<PostDetailView>({ state: 'loading' })
  const [boardReload, setBoardReload] = useState(0)
  const [runtimeReload, setRuntimeReload] = useState(0)
  const [detailReload, setDetailReload] = useState(0)
  const [candidateDetailReload, setCandidateDetailReload] = useState(0)
  const [listEpoch, setListEpoch] = useState(0)
  const [candidateReload, setCandidateReload] = useState<Readonly<{ material: number; view: number }>>({ material: 0, view: 0 })
  const [candidateMaterial, setCandidateMaterial] = useState<CandidatePoolState>({ state: 'loading' })
  const [candidateView, setCandidateView] = useState<CandidatePoolState>({ state: 'loading' })
  const [candidateDetail, setCandidateDetail] = useState<CandidateDetailState>({ state: 'empty' })
  const wasActiveRef = useRef(active)
  const boardRef = useRef<NewsroomBoardState>({ state: 'loading' })

  useEffect(() => { boardRef.current = board }, [board])

  useEffect(() => {
    if (wasActiveRef.current === active) return
    wasActiveRef.current = active
    if (!active) return
    setBoardReload((value) => value + 1)
    setRuntimeReload((value) => value + 1)
    setCandidateReload((value) => ({ material: value.material + 1, view: value.view + 1 }))
  }, [active])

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

  const loadCandidatePool = useCallback((pool: NewsroomPoolKind, aliveRef: { alive: boolean }): void => {
    const setter = pool === 'material' ? setCandidateMaterial : setCandidateView
    if (client.candidateBoard === undefined) {
      setter({ state: 'sample', reason: 'not-wired' })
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
      if (data.items.length === 0) {
        setter({ state: 'sample', reason: 'empty' })
        return
      }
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

  useEffect(() => {
    if (selection.kind !== 'candidate' || selection.id === undefined) {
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
      if (!alive) return
      if (result.state === 'unavailable' || result.candidate === null) {
        setCandidateDetail({ state: 'error' })
        return
      }
      setCandidateDetail({ state: 'real', candidate: result.candidate })
    }).catch(() => { if (alive) setCandidateDetail({ state: 'error' }) })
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
      setDetail({ state: 'post', post: mapped, activeStep: -1 })
    }).catch(() => { if (alive) setDetail({ state: 'error' }) })
    return () => { alive = false }
  }, [client, selection, detailReload, listEpoch, board.state])

  const onSelectWriting = useCallback((row: NewsroomBoardRow): void => {
    setSelection({ kind: 'writing', id: row.postId })
  }, [])
  const onSelectPublished = useCallback((row: NewsroomBoardRow): void => {
    setSelection({ kind: 'published', id: row.postId })
  }, [])
  const onSelectCandidate = useCallback((pool: NewsroomPoolKind, index: number): void => {
    setSelection({ kind: 'candidate', pool, index })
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
  const retryCandidatePool = useCallback((pool: NewsroomPoolKind): void => {
    setCandidateReload((value) => ({ ...value, [pool]: value[pool] + 1 }))
  }, [])
  const retryCandidateDetail = useCallback((): void => { setCandidateDetailReload((value) => value + 1) }, [])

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
  const detailView: PostDetailView = useMemo(() => {
    if (detail.state !== 'post') return detail
    if (detail.post.boardState !== 'drafting') return detail
    if (runtime.state !== 'running' || runtime.latest.workKey !== detail.post.id) return detail
    const currentStep = runtime.latest.currentStep
    if (currentStep === undefined) return detail
    return { ...detail, activeStep: currentStep.index }
  }, [detail, runtime])

  return Object.freeze({
    active,
    board,
    runtime,
    selection,
    detail: detailView,
    writing,
    published,
    ...(selectedId === undefined ? {} : { selectedId }),
    onSelectWriting,
    onSelectPublished,
    onSelectCandidate,
    onSelectRealCandidate,
    candidatePools: Object.freeze({ material: candidateMaterial, view: candidateView }),
    candidateDetail,
    retryCandidatePool,
    retryCandidateDetail,
    retryBoard,
    retryDetail,
    retryRuntime
  })
}
