import { useCallback, useEffect, useRef, useState } from 'react'

import type { NewsSentimentSymbol, NewsSentimentWindow } from '../../../../service/intelligence/schema/newsSentiment'
import type { NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'
import type { NewsSentimentClient } from '../../../shared/ipc/newsSentimentClient'

export type NewsSentimentFilters = {
  direction: 'all' | 'bullish' | 'bearish' | 'neutral' | 'mixed'
  sourceId: 'all' | string
  scope: 'market' | NewsSentimentSymbol
  includeNeutral: boolean
}

export type UseNewsSentimentResult = Readonly<{
  view?: NewsSentimentView
  loading: boolean
  failed: boolean
  window: NewsSentimentWindow
  filters: NewsSentimentFilters
  setWindow: (window: NewsSentimentWindow) => void
  setFilters: (next: Partial<NewsSentimentFilters>) => void
  refresh: () => void
}>

const DEFAULT_FILTERS: NewsSentimentFilters = { direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true }

/**
 * How long a read may stay unanswered before the card says it failed.
 *
 * Without a deadline a hung IPC leaves the card on "加载中" forever, which is the other half of the
 * flash bug: the fix for "a failure flashes before the data" must not be "never admit the failure".
 */
const DEFAULT_READ_DEADLINE_MS = 15_000

/**
 * 启动竞态：应用刚起来时舆情库可能还没打开，读口那一下会回 `unavailable`。
 * 一次读失败就报「读取失败」等于把「还没就绪」写成故障（用户 2026-12-03：每次刚启动都这样）。
 * 有限重试：同一轮读最多试 `READ_ATTEMPTS` 次、退避 `RETRY_DELAY_MS`，全都失败才判失败——
 * 真故障照旧会露出来，启动竞态自己恢复。
 */
const READ_ATTEMPTS = 3
const RETRY_DELAY_MS = 1_500

/** One read per window/refresh. Never polls: the dashboard is a snapshot, not a stream. */
export function useNewsSentiment(input: {
  client: Pick<NewsSentimentClient, 'query'>
  now: () => Date
  /** Tests shorten this; production keeps the deadline above. */
  readDeadlineMs?: number
  /** 重试间隔；测试缩短它，生产用 `RETRY_DELAY_MS`。 */
  readRetryDelayMs?: number
  /**
   * The interface language. Titles and body translations are resolved **on the server for the
   * language in force when the read runs**, so a language switch has to re-read: without this the
   * drawer keeps the previous language's strings while the chrome has already changed.
   */
  language?: string
}): UseNewsSentimentResult {
  const [window, setWindow] = useState<NewsSentimentWindow>('all')
  const [filters, setFiltersState] = useState<NewsSentimentFilters>(DEFAULT_FILTERS)
  const [view, setView] = useState<NewsSentimentView>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [asOf, setAsOf] = useState(() => input.now().toISOString())
  const requestId = useRef(0)

  const load = useCallback(async () => {
    const id = ++requestId.current
    setLoading(true)
    setFailed(false)
    const deadlineMs = input.readDeadlineMs ?? DEFAULT_READ_DEADLINE_MS
    try {
      for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt++) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = new Promise<'deadline'>((resolve) => {
          timer = setTimeout(() => resolve('deadline'), deadlineMs)
        })
        let next: NewsSentimentView | 'deadline'
        try {
          next = await Promise.race([
            input.client.query({ asOf, window, limit: 100 }),
            deadline
          ])
        } finally {
          if (timer !== undefined) clearTimeout(timer)
        }
        if (id !== requestId.current) return
        if (next === 'deadline') {
          // Bounded waiting, not endless: a read that never answers becomes a failure the reader can
          // retry, and whatever was already on screen stays (the callers keep data + mark it older).
          setFailed(true)
          return
        }
        // 启动竞态：库/服务还没就绪时读口回 `unavailable`。重试到上限再判失败，别把「还没起好」
        // 写成「读取失败」；真读失败重试也不会变好，所以次数是有限的。
        if (next.state === 'unavailable' && attempt < READ_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, (input.readRetryDelayMs ?? RETRY_DELAY_MS) * attempt))
          if (id !== requestId.current) return
          continue
        }
        setView(next)
        setFailed(next.state === 'unavailable')
        return
      }
    } catch {
      if (id !== requestId.current) return
      setFailed(true)
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [asOf, input.client, input.language, input.readDeadlineMs, input.readRetryDelayMs, window])

  useEffect(() => {
    void load()
  }, [load])

  const refresh = useCallback(() => {
    setAsOf(input.now().toISOString())
  }, [input.now])

  const setWindowAndReload = useCallback((next: NewsSentimentWindow) => {
    setWindow(next)
    setAsOf(input.now().toISOString())
  }, [input.now])

  const setFilters = useCallback((next: Partial<NewsSentimentFilters>) => {
    setFiltersState((current) => ({ ...current, ...next }))
  }, [])

  return { view, loading, failed, window, filters, setWindow: setWindowAndReload, setFilters, refresh }
}
