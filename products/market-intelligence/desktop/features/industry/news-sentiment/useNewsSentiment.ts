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

/**
 * 超时算不算可以再等一次。
 *
 * 「库还没就绪」表现为 `unavailable`，但要等它回话的那一段时间里，主进程可能正忙着启动迁移
 * （2026-12-04 12:33 那次的日志：日历启动迁移在写库）。这种情况下 IPC 不是失败，是慢。
 * 所以超时**再给一次**，但只给一次——两次都超时就是真不回答，继续等只是让读者对着转圈。
 */
const MAX_DEADLINE_RETRIES = 1

/**
 * 读不到时那条**能落进 app.log** 的记录（用户 2026-12-04「怎么都坏了」）。
 *
 * 为什么不写在主进程：主进程里这套诊断用的是 `console.warn`，而 `app.log` 只收结构化 logger 与
 * 渲染层 console —— 所以过去那些 `MI_*` 标记一条都没落盘，`grep MI_ app.log` 是 0 条。
 * 渲染层 console.warn 会被转发进 app.log，这条路今天就能用，不必等下一次重启才生效。
 */
function logReadFailed(reason: 'deadline' | 'unavailable' | 'threw', detail: Record<string, unknown>): void {
  console.warn(JSON.stringify({ marker: 'MI_NEWS_SENTIMENT_READ_FAILED', reason, ...detail }))
}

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
    let deadlineRetries = 0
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
          // 超时先当「慢」再当「失败」：启动期主进程可能在迁移写库，IPC 不回话不等于它坏了。
          // 只多给一次；两次都不回答就判失败，界面上有「重试」，别让读者一直对着转圈。
          logReadFailed('deadline', { attempt, deadlineMs, window, asOf })
          if (deadlineRetries < MAX_DEADLINE_RETRIES) {
            deadlineRetries += 1
            await new Promise((resolve) => setTimeout(resolve, (input.readRetryDelayMs ?? RETRY_DELAY_MS) * attempt))
            if (id !== requestId.current) return
            continue
          }
          // Bounded waiting, not endless: a read that never answers becomes a failure the reader can
          // retry, and whatever was already on screen stays (the callers keep data + mark it older).
          setFailed(true)
          return
        }
        // 启动竞态：库/服务还没就绪时读口回 `unavailable`。重试到上限再判失败，别把「还没起好」
        // 写成「读取失败」；真读失败重试也不会变好，所以次数是有限的。
        if (next.state === 'unavailable' && attempt < READ_ATTEMPTS) {
          logReadFailed('unavailable', {
            attempt,
            window,
            asOf,
            ...('unavailableReason' in next && next.unavailableReason !== undefined ? { unavailableReason: next.unavailableReason } : {})
          })
          await new Promise((resolve) => setTimeout(resolve, (input.readRetryDelayMs ?? RETRY_DELAY_MS) * attempt))
          if (id !== requestId.current) return
          continue
        }
        if (next.state === 'unavailable') {
          logReadFailed('unavailable', {
            attempt,
            final: true,
            window,
            asOf,
            ...('unavailableReason' in next && next.unavailableReason !== undefined ? { unavailableReason: next.unavailableReason } : {})
          })
        }
        setView(next)
        setFailed(next.state === 'unavailable')
        return
      }
    } catch (error) {
      if (id !== requestId.current) return
      logReadFailed('threw', { window, asOf, error: error instanceof Error ? `${error.name}:${error.message}` : String(error) })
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
