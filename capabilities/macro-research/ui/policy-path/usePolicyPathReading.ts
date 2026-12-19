import { useCallback, useEffect, useState } from 'react'

import type { PolicyPathReading } from '../../policy-path/policyPathQueryService'

export type PolicyPathReadResult =
  | Readonly<{ state: 'available'; asOf: string; reading: PolicyPathReading }>
  | Readonly<{ state: 'unavailable'; failureCode: string }>

/** 读口由挂载处注入（IPC 客户端留产品，能力包不认识产品 id）。 */
export type PolicyPathReadClient = Readonly<{ read: (asOf: string) => Promise<PolicyPathReadResult> }>

/**
 * Reads the policy path once at mount, every ten minutes, and whenever `revision` moves
 * (a collector wrote the store).
 *
 * Ten minutes matches the collection cadence: polling faster would re-read the same stored row.
 * A failed read keeps the previous reading on screen rather than blanking the block.
 */
export function usePolicyPathReading(client: PolicyPathReadClient, enabled: boolean, revision?: number): Readonly<{
  result?: PolicyPathReadResult
  /** 「再试一次」：立刻重读一次，不等十分钟那一轮。读失败时卡片靠它给唯一动作。 */
  reload: () => void
}> {
  const [result, setResult] = useState<PolicyPathReadResult | undefined>(undefined)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick(value => value + 1), [])
  useEffect(() => {
    if (!enabled) return undefined
    let cancelled = false
    const read = async () => {
      // A failed read keeps the previous reading: nothing is set, nothing is blanked.
      const next = await client.read(new Date().toISOString()).catch(() => undefined)
      if (!cancelled && next !== undefined) setResult(next)
    }
    void read()
    const timer = setInterval(() => { void read() }, 10 * 60_000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [client, enabled, tick, revision])
  return { ...(result === undefined ? {} : { result }), reload }
}
