import { useEffect, useId, useSyncExternalStore } from 'react'

import type { MarketAnalysisTimelineClient } from '../read/marketAnalysisTimelineClient'
import { analysisTimelineRefreshPolicy } from './analysisTimelineRefreshPolicy'
import type { AnalysisRequestState } from './marketAnalysisRequestState'

/**
 * 「现在有没有一次分析在跑」——**一处定义**（用户 2026-11-18 的教训：两处各判一次，就会
 * 出现「按钮亮着、点下去被单飞拦」）。
 *
 * 为什么不能只看 `requestState`：自动跑起来、或别处触发的运行，这个窗口的 `requestState` 是
 * `idle`，但时间轴条目里已经有 `running`。所以禁用状态读的是**条目**里的运行态。
 *
 * 首页**没有时间轴上下文**（§9.12.3）：那里没有 `entries`，只有自己的请求状态。所以判据的输入是
 * 显式的「请求状态 + 正在跑的条目」，两份来源（看板的时间轴、首页的请求）交给同一个函数判。
 */
export type AnalysisRunInFlightSource = Readonly<{
  requestState: AnalysisRequestState
  entries?: readonly Readonly<{ status: string }>[]
  /**
   * 没有条目的页面（首页）用它把别处起的运行接上：挂载即探一次平台运行表，在跑期间继续探。
   *
   * 有时间轴的页面不传：它自己的 `entries` 就是运行态，多探一次只是多一次 IPC 与一次可能过期的
   * 读数（时间轴的用例按读取次数断言，多出来的一读就是假红）。
   */
  watchRuntime?: boolean
}>

export function analysisRunInFlight(source: AnalysisRunInFlightSource): boolean {
  const runInFlight = (source.entries ?? []).some((entry) => entry.status === 'running')
  // `preparing` 也是「已经在跑」：冻结排上了、还没结束，按钮不该再让人点一次。
  return source.requestState === 'loading' || source.requestState === 'queued' || source.requestState === 'preparing' || runInFlight
}

/**
 * 跨页面的那一份：**同一个派生**必须同时管住看板与首页（§9.12.2 验收 5）。
 *
 * 两个消费者各自只能看到自己那一页的状态：看板看时间轴条目，首页看自己发的请求。切页时另一页
 * 卸载了，它知道的那一份也随之消失，所以还要一份不依赖页面的运行态——平台最近一次运行的
 * `status`（`getLatestAttempt`，与时间轴轮询读的是同一张运行表）。三处合起来只有一个答案：
 *
 * - 任一在挂的消费者报「在跑」（`holders`）；
 * - 或平台运行表里最近一次运行仍是 `queued`/`running`（`runtimeInFlight`，挂载即探一次，
 *   在跑期间按请求轮询的节奏重探）。
 *
 * 不在这儿写「某一次请求超时了就算没跑」之类的第二套判断：终态由运行表说。
 */
let timelineClient: Pick<MarketAnalysisTimelineClient, 'getLatestAttempt'> | undefined

/** 由产品装配注入客户端实例（平台不写死产品 id）。 */
export function configureAnalysisRunInFlightClient(client: Pick<MarketAnalysisTimelineClient, 'getLatestAttempt'>): void {
  timelineClient = client
}

const holders = new Set<string>()
let runtimeInFlight = false
let snapshot = false
const listeners = new Set<() => void>()

function recompute(): void {
  const next = holders.size > 0 || runtimeInFlight
  if (next === snapshot) return
  snapshot = next
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function readSnapshot(): boolean {
  return snapshot
}

/** 运行态探针：只在有消费者挂载时存在，卸载即停（不在壳里留一个常驻轮询）。 */
let watchers = 0
let probeTimer: ReturnType<typeof setTimeout> | undefined

function stopProbe(): void {
  if (probeTimer === undefined) return
  clearTimeout(probeTimer)
  probeTimer = undefined
}

function scheduleProbe(): void {
  stopProbe()
  probeTimer = setTimeout(() => { void probeRuntime() }, analysisTimelineRefreshPolicy.pollIntervalMs)
}

async function probeRuntime(): Promise<void> {
  if (watchers === 0 || timelineClient === undefined) return
  const attempt = await timelineClient.getLatestAttempt()
  if (watchers === 0) return
  runtimeInFlight = attempt !== null && (attempt.status === 'queued' || attempt.status === 'running')
  recompute()
  if (runtimeInFlight) scheduleProbe()
}

/**
 * 一个消费者（看板的按钮、首页的按钮）读它，得到的就是「现在能不能点」。
 *
 * 本地那份立刻生效（点下去到 IPC 回答之间不留可点窗口）；共享那份负责跨页面与自动运行。
 */
export function useAnalysisRunInFlight(source: AnalysisRunInFlightSource): boolean {
  const id = useId()
  const localInFlight = analysisRunInFlight(source)

  useEffect(() => {
    if (!localInFlight) return undefined
    holders.add(id)
    recompute()
    return () => {
      holders.delete(id)
      recompute()
    }
  }, [id, localInFlight])

  const watchRuntime = source.watchRuntime === true
  useEffect(() => {
    if (!watchRuntime) return undefined
    watchers += 1
    if (watchers === 1) void probeRuntime()
    return () => {
      watchers -= 1
      if (watchers === 0) {
        stopProbe()
        runtimeInFlight = false
        recompute()
      }
    }
  }, [watchRuntime])

  const shared = useSyncExternalStore(subscribe, readSnapshot, readSnapshot)
  return localInFlight || shared
}
