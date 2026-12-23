/**
 * 流状态启动真相：health 里上一进程留下的 live/reconnecting/blocked 不属于当前进程。
 * 每次 reconcileStreams 先把不是当前目标的流写成 disabled；仍属目标的活动通道原样保留。
 */
import type { ExchangePermissionCheckId } from '../contracts/exchangeDefinition'
import { emptyConnectionHealth, type ConnectionHealthRecord } from './healthStore'

export type InactiveStreamResetDeps = Readonly<{
  writeHealth: (
    connectionId: string,
    mutate: (previous: ConnectionHealthRecord | undefined) => ConnectionHealthRecord
  ) => Promise<void>
  now: () => string
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Readonly<Record<string, unknown>>) => void
}>

export function createInactiveStreamReset(
  deps: InactiveStreamResetDeps
): (
  connectionId: string,
  exchangeId: string,
  permissionIds: readonly ExchangePermissionCheckId[],
  declared: readonly Readonly<{ accountScope: string; marketKind: 'spot' | 'derivative' }>[],
  desiredStatusByKey: ReadonlyMap<string, 'disabled' | 'connecting' | 'live' | 'reconnecting' | 'blocked'>
) => Promise<void> {
  return async (connectionId, exchangeId, permissionIds, declared, desiredStatusByKey) => {
    try {
      await deps.writeHealth(connectionId, (previous) => {
        const base = previous ?? emptyConnectionHealth(exchangeId, permissionIds)
        const existing = [...(base.streams ?? [])]
        const seen = new Set(existing.map((item) => `${item.accountScope}:${item.marketKind}`))
        for (const channel of declared) {
          const key = `${channel.accountScope}:${channel.marketKind}`
          if (seen.has(key)) continue
          existing.push({
            accountScope: channel.accountScope, marketKind: channel.marketKind,
            status: desiredStatusByKey.get(key) ?? 'disabled',
            lastChangedAt: deps.now(), lastErrorCode: null
          })
        }
        const streams = existing.map((item) => {
          const key = `${item.accountScope}:${item.marketKind}`
          const status = desiredStatusByKey.get(key) ?? 'disabled'
          if (item.status === status && (status !== 'disabled' || item.lastErrorCode === null)) return item
          return Object.freeze({
            ...item, status, lastChangedAt: deps.now(), lastErrorCode: null
          })
        })
        return Object.freeze({ ...base, streams: Object.freeze(streams) })
      })
    } catch {
      deps.log?.('warn', 'retrospect.stream.reset-failed', { connectionId })
    }
  }
}
