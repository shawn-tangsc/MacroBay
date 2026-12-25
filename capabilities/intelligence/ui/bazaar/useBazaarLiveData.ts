import { useCallback, useEffect, useState } from 'react'

import type { NewsSentimentClient } from '../read/newsSentimentClient'
import type { SquareHotTopicsBoardClient } from '../read/squareHotTopicsBoardClient'
import type { BloggerFeedClient } from '../read/bloggerFeedClient'
import {
  BLOGGER_FEED_DEFAULT_LIMIT,
  BLOGGER_FEED_DEFAULT_WINDOW
} from '../../contracts/bloggerPosts'
import {
  BAZAAR_NEWS_QUERY_LIMIT,
  selectBazaarNewsItems,
  type BazaarNewsItem,
  type BazaarWindowId
} from './bazaarModel'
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
import { mapBloggerFeed, type BazaarBloggerFeed } from './bloggersModel'
import {
  collectionHealthOfSourceHealth,
  type BazaarBloggerCollectionRead,
  type BazaarSourceHealthClient
} from './bazaarSourceHealth'

export type BazaarLiveClient = Pick<NewsSentimentClient, 'query' | 'getItem' | 'getPatrol'>
export type BazaarLiveBoardClient = Pick<SquareHotTopicsBoardClient, 'getBoard'>
export type BazaarBloggerClient = Pick<BloggerFeedClient, 'getFeed'>

const INITIAL_NEWS: BazaarLiveNews = { state: 'loading', items: [], newestAt: null, reason: null, message: null }
const INITIAL_HOT: BazaarLiveHot = { state: 'loading', items: [], capturedAt: null, expired: false, message: null }
const INITIAL_PATROL: BazaarLivePatrol = { state: 'loading', rounds: [], message: null }
const INITIAL_DETAIL: BazaarLiveDetail = { state: 'idle', item: undefined, message: null }
const INITIAL_BLOGGERS: BazaarBloggerFeed = { state: 'loading', items: [], reason: null }
const HIDDEN_BLOGGERS: BazaarBloggerFeed = { state: 'hidden', items: [], reason: null }
const SOURCE_HEALTH_TIMEOUT_MS = 3000

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useBazaarLiveData(input: Readonly<{
  client: BazaarLiveClient
  boardClient: BazaarLiveBoardClient
  bloggerClient?: BazaarBloggerClient
  sourceHealthClient?: BazaarSourceHealthClient
  windowId: BazaarWindowId
  selectedNewsId: string | null
  active: boolean
  time: BazaarTime
}>): Readonly<{
  news: BazaarLiveNews
  hot: BazaarLiveHot
  patrol: BazaarLivePatrol
  detail: BazaarLiveDetail
  bloggers: BazaarBloggerFeed
  collectionHealth: BazaarBloggerCollectionRead
  retryNews: () => void
  retryHot: () => void
  retryPatrol: () => void
  retryDetail: () => void
  retryBloggers: () => void
}> {
  const { client, boardClient, bloggerClient, sourceHealthClient, windowId, selectedNewsId, active, time } = input
  const [news, setNews] = useState<BazaarLiveNews>(INITIAL_NEWS)
  const [hot, setHot] = useState<BazaarLiveHot>(INITIAL_HOT)
  const [patrol, setPatrol] = useState<BazaarLivePatrol>(INITIAL_PATROL)
  const [detail, setDetail] = useState<BazaarLiveDetail>(INITIAL_DETAIL)
  const [bloggers, setBloggers] = useState<BazaarBloggerFeed>(bloggerClient === undefined ? HIDDEN_BLOGGERS : INITIAL_BLOGGERS)
  const [collectionHealth, setCollectionHealth] = useState<BazaarBloggerCollectionRead>(
    sourceHealthClient === undefined ? { state: 'unavailable' } : { state: 'loading' }
  )
  const [newsNonce, setNewsNonce] = useState(0)
  const [hotNonce, setHotNonce] = useState(0)
  const [patrolNonce, setPatrolNonce] = useState(0)
  const [detailNonce, setDetailNonce] = useState(0)
  const [bloggerNonce, setBloggerNonce] = useState(0)

  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    setNews({ state: 'loading', items: [], newestAt: null, reason: null, message: null })
    const asOf = new Date().toISOString()
    const load = async (): Promise<void> => {
      // 先拉 100 条候选池（读口 limit 上限），再给池里没有的窗口来源按 sourceId 补查最新一条，
      // 最后按「每个来源保底最新一条 + 其余按时间补满 60」选列表（总数仍 60）。
      const view = await client.query({ asOf, window: windowId, scope: 'market', limit: BAZAAR_NEWS_QUERY_LIMIT })
      if (cancelled) return
      if (view.state === 'unavailable') {
        setNews({ state: 'unavailable', items: [], newestAt: null, reason: view.unavailableReason ?? null, message: null })
        return
      }
      if (view.state === 'empty') {
        setNews({ state: 'empty', items: [], newestAt: null, reason: null, message: null })
        return
      }
      const pool = view.items.map((item) => mapBazaarNewsItem(item, time.language))
      const poolSources = new Set(pool.map((item) => item.source))
      const missingSources = [...new Set((view.availableSources ?? []).map((source) => source.sourceId))]
        .filter((sourceId) => !poolSources.has(sourceId))
      const extras: BazaarNewsItem[] = []
      if (missingSources.length > 0) {
        const views = await Promise.all(missingSources.map(async (sourceId) => {
          try {
            return await client.query({
              asOf, window: windowId, scope: 'market', sourceId, limit: 1, lightweight: true
            })
          } catch {
            return undefined
          }
        }))
        if (cancelled) return
        for (const extraView of views) {
          if (extraView === undefined || extraView.state !== 'available') continue
          for (const item of extraView.items) extras.push(mapBazaarNewsItem(item, time.language))
        }
      }
      const items = selectBazaarNewsItems([...pool, ...extras])
      setNews({
        state: items.length === 0 ? 'empty' : 'available',
        items,
        newestAt: items[0]?.publishedAt ?? null,
        reason: null,
        message: null
      })
    }
    void load().catch((error: unknown) => {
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

  useEffect(() => {
    if (sourceHealthClient === undefined) {
      setCollectionHealth({ state: 'unavailable' })
      return undefined
    }
    if (!active) return undefined
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    setCollectionHealth({ state: 'loading' })
    // 来源健康读不到/超时都是「读不到」，不能退化成「尚未采集」；超时只清计时器，不重试。
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('source health timeout')), SOURCE_HEALTH_TIMEOUT_MS)
    })
    void Promise.race([
      sourceHealthClient.getSources({ asOf: new Date().toISOString() }),
      timeout
    ]).then((result) => {
      if (cancelled) return
      setCollectionHealth(collectionHealthOfSourceHealth(result))
    }).catch(() => {
      if (cancelled) return
      setCollectionHealth({ state: 'unavailable' })
    }).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [sourceHealthClient, active, bloggerNonce])

  useEffect(() => {
    if (bloggerClient === undefined) {
      setBloggers(HIDDEN_BLOGGERS)
      return undefined
    }
    if (!active) return undefined
    let cancelled = false
    setBloggers(INITIAL_BLOGGERS)
    const asOf = new Date().toISOString()
    void bloggerClient.getFeed({
      asOf, window: BLOGGER_FEED_DEFAULT_WINDOW, limit: BLOGGER_FEED_DEFAULT_LIMIT
    }).then((view) => {
      if (cancelled) return
      setBloggers(mapBloggerFeed(view))
    }).catch((error: unknown) => {
      if (cancelled) return
      setBloggers({ state: 'unavailable', items: [], reason: messageOf(error) })
    })
    return () => { cancelled = true }
  }, [bloggerClient, active, bloggerNonce])

  const retryNews = useCallback(() => { setNewsNonce((value) => value + 1) }, [])
  const retryHot = useCallback(() => { setHotNonce((value) => value + 1) }, [])
  const retryPatrol = useCallback(() => { setPatrolNonce((value) => value + 1) }, [])
  const retryDetail = useCallback(() => { setDetailNonce((value) => value + 1) }, [])
  const retryBloggers = useCallback(() => { setBloggerNonce((value) => value + 1) }, [])

  return { news, hot, patrol, detail, bloggers, collectionHealth, retryNews, retryHot, retryPatrol, retryDetail, retryBloggers }
}
