import { useCallback, useEffect, useState } from 'react'

import type { NewsSentimentClient } from '../read/newsSentimentClient'
import type { SquareHotTopicsBoardClient } from '../read/squareHotTopicsBoardClient'
import type { BazaarWindowId } from './bazaarModel'
import type { BazaarTime } from './bazaarTime'
import {
  mapBazaarHotBoard,
  mapBazaarNewsDetail,
  mapBazaarNewsItem,
  mapBazaarPatrol,
  type BazaarLiveDetail,
  type BazaarLiveHot,
  type BazaarLiveNews,
  type BazaarLivePatrol
} from './bazaarLiveData'

export type BazaarLiveClient = Pick<NewsSentimentClient, 'query' | 'getItem' | 'getPatrol'>
export type BazaarLiveBoardClient = Pick<SquareHotTopicsBoardClient, 'getBoard'>

const INITIAL_NEWS: BazaarLiveNews = { state: 'loading', items: [], newestAt: null, reason: null, message: null }
const INITIAL_HOT: BazaarLiveHot = { state: 'loading', items: [], capturedAt: null, expired: false, message: null }
const INITIAL_PATROL: BazaarLivePatrol = { state: 'loading', rounds: [], message: null }
const INITIAL_DETAIL: BazaarLiveDetail = { state: 'idle', item: undefined, message: null }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useBazaarLiveData(input: Readonly<{
  client: BazaarLiveClient
  boardClient: BazaarLiveBoardClient
  windowId: BazaarWindowId
  selectedNewsId: string | null
  active: boolean
  time: BazaarTime
}>): Readonly<{
  news: BazaarLiveNews
  hot: BazaarLiveHot
  patrol: BazaarLivePatrol
  detail: BazaarLiveDetail
  retryNews: () => void
  retryHot: () => void
  retryPatrol: () => void
  retryDetail: () => void
}> {
  const { client, boardClient, windowId, selectedNewsId, active, time } = input
  const [news, setNews] = useState<BazaarLiveNews>(INITIAL_NEWS)
  const [hot, setHot] = useState<BazaarLiveHot>(INITIAL_HOT)
  const [patrol, setPatrol] = useState<BazaarLivePatrol>(INITIAL_PATROL)
  const [detail, setDetail] = useState<BazaarLiveDetail>(INITIAL_DETAIL)
  const [newsNonce, setNewsNonce] = useState(0)
  const [hotNonce, setHotNonce] = useState(0)
  const [patrolNonce, setPatrolNonce] = useState(0)
  const [detailNonce, setDetailNonce] = useState(0)

  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    setNews({ state: 'loading', items: [], newestAt: null, reason: null, message: null })
    const asOf = new Date().toISOString()
    void client.query({ asOf, window: windowId, scope: 'market', limit: 60 }).then((view) => {
      if (cancelled) return
      if (view.state === 'unavailable') {
        setNews({ state: 'unavailable', items: [], newestAt: null, reason: view.unavailableReason ?? null, message: null })
        return
      }
      if (view.state === 'empty') {
        setNews({ state: 'empty', items: [], newestAt: null, reason: null, message: null })
        return
      }
      const items = view.items.map((item) => mapBazaarNewsItem(item, time.language))
      setNews({ state: 'available', items, newestAt: items[0]?.publishedAt ?? null, reason: null, message: null })
    }).catch((error: unknown) => {
      if (cancelled) return
      setNews({ state: 'unavailable', items: [], newestAt: null, reason: null, message: messageOf(error) })
    })
    return () => { cancelled = true }
  }, [client, windowId, active, newsNonce, time.language])

  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    setHot(INITIAL_HOT)
    void boardClient.getBoard().then((view) => {
      if (cancelled) return
      setHot(mapBazaarHotBoard(view))
    }).catch((error: unknown) => {
      if (cancelled) return
      setHot({ state: 'unavailable', items: [], capturedAt: null, expired: false, message: messageOf(error) })
    })
    return () => { cancelled = true }
  }, [boardClient, active, hotNonce])

  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    setPatrol(INITIAL_PATROL)
    void client.getPatrol().then((view) => {
      if (cancelled) return
      setPatrol(mapBazaarPatrol(view))
    }).catch((error: unknown) => {
      if (cancelled) return
      setPatrol({ state: 'unavailable', rounds: [], message: messageOf(error) })
    })
    return () => { cancelled = true }
  }, [client, active, patrolNonce])

  useEffect(() => {
    if (!active || selectedNewsId === null) {
      setDetail(INITIAL_DETAIL)
      return undefined
    }
    let cancelled = false
    setDetail({ state: 'loading', item: undefined, message: null })
    const asOf = new Date().toISOString()
    void client.getItem({ itemId: selectedNewsId, asOf }).then((view) => {
      if (cancelled) return
      if (view === undefined) {
        setDetail({ state: 'missing', item: undefined, message: null })
        return
      }
      setDetail({ state: 'available', item: mapBazaarNewsDetail(view, time.language), message: null })
    }).catch((error: unknown) => {
      if (cancelled) return
      setDetail({ state: 'unavailable', item: undefined, message: messageOf(error) })
    })
    return () => { cancelled = true }
  }, [client, selectedNewsId, active, detailNonce, time.language])

  const retryNews = useCallback(() => { setNewsNonce((value) => value + 1) }, [])
  const retryHot = useCallback(() => { setHotNonce((value) => value + 1) }, [])
  const retryPatrol = useCallback(() => { setPatrolNonce((value) => value + 1) }, [])
  const retryDetail = useCallback(() => { setDetailNonce((value) => value + 1) }, [])

  return { news, hot, patrol, detail, retryNews, retryHot, retryPatrol, retryDetail }
}
