import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { NotificationEventCatalogEntry } from '@platform/notifications/contracts/notificationEventCatalog'

import {
  clearChannelEventWriteFailure,
  failedChannelEventWriteDesired,
  failedChannelEventWriteIds,
  markChannelEventWriteFailed
} from './channelEventWriteFailures'
import type { NotificationSettingsClient } from './useNotificationSettingsData'

/**
 * 平台通知设置页的「推送提醒」：按事件目录筛出**批准含 `channel`** 的事件，逐个给「推不推频道」开关。
 *
 * 三条行为从旧产品通知页原样迁来（数据本来就是平台 `settings.notifications.channelEvents`）：
 * - 写只走 `setChannelEvent`，页面不自己拼设置；主进程只接受批准含 `channel` 的事件；
 * - 没写过的按**开**（`getChannelEvents()` 只返回存过的键，缺省键在这里补，读回 `false` 不会被覆盖）；
 * - 写失败**保留读者刚选的值**，在该行挂「这次没有保存上」，直到写成功或平台读回值等于想写的值。
 *
 * 失败记录在模块级（`channelEventWriteFailures.ts`）：设置页切换别的面板会卸载本组件，
 * 失败提示不能随卸载消失，否则读者回来只看到开关又弹回去。
 */

export type ChannelEventSettingsState = {
  status: 'loading' | 'ready' | 'error'
  /** 批准含 `channel` 的事件，按目录顺序。 */
  events: readonly NotificationEventCatalogEntry[]
  /** 每个事件当前推不推频道；缺省按开。 */
  values: Readonly<Record<string, boolean>>
  /** 正在保存的事件（该行开关禁用，防连点）。 */
  savingEventIds: ReadonlySet<string>
  /** 还挂着「没存上」的事件；只影响它自己那一行。 */
  failedEventIds: ReadonlySet<string>
  reload: () => void
  toggle: (eventId: string, enabled: boolean) => void
}

function isDeliverableChannel(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'deliverable' in value && (value as { deliverable?: unknown }).deliverable === true
}

/** 频道是否就绪：推送端口装配好且至少一个可投递目标；不可用**不禁用**开关，只提示。 */
export function isChannelDeliveryReady(delivery: { pushWired: boolean; channels: readonly unknown[] }): boolean {
  if (delivery.pushWired !== true) return false
  return delivery.channels.some(isDeliverableChannel)
}

export function useChannelEventSettings(client: NotificationSettingsClient): ChannelEventSettingsState {
  const [status, setStatus] = useState<ChannelEventSettingsState['status']>('loading')
  const [events, setEvents] = useState<readonly NotificationEventCatalogEntry[]>([])
  const [values, setValues] = useState<Readonly<Record<string, boolean>>>({})
  const [savingIds, setSavingIds] = useState<readonly string[]>([])
  const [failedIds, setFailedIds] = useState<readonly string[]>(() => failedChannelEventWriteIds())
  const [nonce, setNonce] = useState(0)
  const mounted = useRef(true)
  const requestSeq = useRef(new Map<string, number>())

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const reload = useCallback((): void => {
    setNonce((value) => value + 1)
  }, [])

  useEffect(() => {
    let alive = true
    setStatus('loading')
    const read = async (): Promise<void> => {
      const readCatalog = client.listEventCatalog
      const readChannelEvents = client.getChannelEvents
      if (readCatalog === undefined || readChannelEvents === undefined) {
        // 旧构建 / preload 没接：没有事件开关这一区，不把缺失当错误。
        if (!alive) return
        setEvents([])
        setValues({})
        setFailedIds(failedChannelEventWriteIds())
        setStatus('ready')
        return
      }
      try {
        const [catalog, stored] = await Promise.all([readCatalog(), readChannelEvents()])
        if (!alive) return
        const available = catalog.filter((entry) =>
          Array.isArray(entry.approvedDisruptionLevels) && entry.approvedDisruptionLevels.includes('channel')
        )
        const next: Record<string, boolean> = {}
        for (const entry of available) {
          const storedValue = typeof stored[entry.id] === 'boolean' ? stored[entry.id] : true
          const desired = failedChannelEventWriteDesired(entry.id)
          // 平台读回值已经等于当时想写的值 ⇒ 那次写其实生效了，撤掉不存在的失败提示。
          if (desired !== undefined && storedValue === desired) clearChannelEventWriteFailure(entry.id)
          next[entry.id] = failedChannelEventWriteDesired(entry.id) ?? storedValue
        }
        setEvents(available)
        setValues(next)
        setFailedIds(failedChannelEventWriteIds())
        setStatus('ready')
      } catch {
        if (alive) setStatus('error')
      }
    }
    void read()
    return () => {
      alive = false
    }
  }, [client, nonce])

  const toggle = useCallback(
    (eventId: string, enabled: boolean): void => {
      const seq = (requestSeq.current.get(eventId) ?? 0) + 1
      requestSeq.current.set(eventId, seq)
      setValues((current) => ({ ...current, [eventId]: enabled }))
      // 新的一次尝试：先清掉这一行的旧失败（别的行的失败不连坐）。
      clearChannelEventWriteFailure(eventId)
      setFailedIds(failedChannelEventWriteIds())
      setSavingIds((current) => (current.includes(eventId) ? current : [...current, eventId]))
      const write = client.setChannelEvent
      void (async () => {
        try {
          if (write === undefined) throw new Error('notification-channel-event-write-unavailable')
          await write(eventId, enabled)
          if (requestSeq.current.get(eventId) === seq) clearChannelEventWriteFailure(eventId)
        } catch {
          if (requestSeq.current.get(eventId) === seq) markChannelEventWriteFailed(eventId, enabled)
        } finally {
          if (mounted.current) {
            setFailedIds(failedChannelEventWriteIds())
            setSavingIds((current) => current.filter((id) => {
              if (id !== eventId) return true
              const pending = (requestSeq.current.get(id) ?? 0) > seq
              return pending
            }))
          }
        }
      })()
    },
    [client]
  )

  return useMemo(
    () => ({
      status,
      events,
      values,
      savingEventIds: new Set(savingIds),
      failedEventIds: new Set(failedIds),
      reload,
      toggle
    }),
    [status, events, values, savingIds, failedIds, reload, toggle]
  )
}
