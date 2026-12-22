/**
 * 午马出口 IP 探测（技术设计 §3.6）：只读、无参、并发去重、无跨请求缓存。
 *
 * - 有桌面注入的 `probeEgressIp` 端口就用它（带代理诊断）；否则用平台同一 helper + 注入的 fetch 兜底；
 * - 探测失败统一落成 `unavailable { reason: 'network-error', checkedAt }`，不抛异常；
 * - 不写日志、不落盘、不碰连接状态，也不进写命令队列。
 */
import { detectEgressIp } from '@platform/network/egressIp'

import type { EgressIpResult } from '../contracts/egressIp'

export type EgressIpProbeInput = Readonly<{
  fetch: typeof fetch
  now?: () => string
  probeEgressIp?: (timeoutMs?: number) => Promise<EgressIpResult>
}>

export function createEgressIpProbe(input: EgressIpProbeInput): () => Promise<EgressIpResult> {
  let inFlight: Promise<EgressIpResult> | null = null

  const probe = async (): Promise<EgressIpResult> => {
    try {
      if (input.probeEgressIp !== undefined) return await input.probeEgressIp()
      return await detectEgressIp({
        fetch: input.fetch,
        ...(input.now === undefined ? {} : { now: input.now })
      })
    } catch {
      return Object.freeze({
        state: 'unavailable' as const,
        reason: 'network-error' as const,
        checkedAt: input.now === undefined ? new Date().toISOString() : input.now()
      })
    }
  }

  return () => {
    if (inFlight === null) {
      const run = probe()
      inFlight = run
      void run.then(() => { if (inFlight === run) inFlight = null })
    }
    return inFlight
  }
}
