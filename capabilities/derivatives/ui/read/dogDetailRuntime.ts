import { useCallback, useEffect, useState } from 'react'

import { DERIVATIVES_DOG_AGENT_ID } from '../../agents/roles'

/**
 * 戌狗详情页的值班状态（真实运行时状态）。
 *
 * 来源是平台殿的 `statusSummary`（`window.platform.agentHall.statusSummary()`），取本能力自己的
 * 角色 `zodiac-dog` 那一行：`running > 0` 就是真的在跑；没有这份读口、读不到、响应形状不合，
 * 一律返回 `undefined`（界面按缺数据态处理，不填演示句）。`onActivity` 有变化时重读一次，不轮询。
 */
export type DogDetailRuntime = Readonly<{ running: boolean }>

type StatusSummaryResponse = Readonly<{
  state?: unknown
  actors?: unknown
}>

function readRunning(raw: unknown): DogDetailRuntime | undefined {
  if (raw === null || typeof raw !== 'object') return undefined
  const response = raw as StatusSummaryResponse
  if (response.state !== 'available' || !Array.isArray(response.actors)) return undefined
  const actor = response.actors.find((entry): entry is Record<string, unknown> =>
    entry !== null && typeof entry === 'object' && (entry as Record<string, unknown>).actorKey === DERIVATIVES_DOG_AGENT_ID)
  if (actor === undefined) return undefined
  const running = actor.running
  if (typeof running !== 'number' || !Number.isFinite(running)) return undefined
  return Object.freeze({ running: running > 0 })
}

async function queryRuntime(): Promise<DogDetailRuntime | undefined> {
  if (typeof window === 'undefined') return undefined
  const hall = window.platform?.agentHall
  if (hall === undefined || typeof hall.statusSummary !== 'function') return undefined
  try {
    return readRunning(await hall.statusSummary())
  } catch {
    return undefined
  }
}

export function useDogDetailRuntime(injected?: DogDetailRuntime): DogDetailRuntime | undefined {
  const [own, setOwn] = useState<DogDetailRuntime | undefined>(undefined)
  const enabled = injected === undefined
  useEffect(() => {
    if (!enabled) return undefined
    let alive = true
    const refresh = (): void => {
      void queryRuntime().then((value) => { if (alive) setOwn(value) })
    }
    refresh()
    const hall = typeof window === 'undefined' ? undefined : window.platform?.agentHall
    const off = typeof hall?.onActivity === 'function' ? hall.onActivity(() => { refresh() }) : undefined
    return () => {
      alive = false
      if (typeof off === 'function') off()
    }
  }, [enabled])
  return injected ?? own
}

/** 给用例/宿主注入用：读一次（不订阅）。 */
export function useDogDetailRuntimeReader(): () => Promise<DogDetailRuntime | undefined> {
  return useCallback(() => queryRuntime(), [])
}
