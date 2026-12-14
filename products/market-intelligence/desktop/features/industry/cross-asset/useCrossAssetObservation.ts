import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import type { createCrossAssetObservationClient } from '../../../shared/ipc/crossAssetObservationClient'
import {
  crossAssetViewPolicy, emptyCrossAssetObservationView, retainCrossAssetObservation,
  type CrossAssetObservationHandle, type CrossAssetObservationView
} from './crossAssetObservationStore'

export { crossAssetViewPolicy }
export type { CrossAssetObservationView }

/**
 * Reads the cross-asset snapshot the 市场状态 panel shows.
 *
 * 同一個客户端实例只开**一条**读（2026-12-14）：面板与驾驶舱现价两个消费者共用租约与轮询，
 * 卸载最后一个订阅者时才释放。shared 的持有与释放都在 `crossAssetObservationStore.ts` 里，
 * 这个 hook 只负责把那份读数接到 React 上。
 *
 * `enabled: false`（格都关了 / 客户端还没放行）：一次请求都不发，读数停在加载态。
 *
 * **页签被切走也要停**（2026-12-14 22:55 那条 `main.event-loop-lag 12572`）：工作区的页签全部常驻挂载，
 * `document.hidden` 只反映窗口，不反映「这一页是不是正在看」。以前看板页签切走后那条 1 秒轮询照发，
 * 主进程每秒重算一遍相对强弱换人——没人看的读数在占主线程。现在读 `usePageActive()`：切走停表并交回
 * 租约，切回立刻补一次。
 */
export function useCrossAssetObservation({
  client, enabled = true
}: {
  client: ReturnType<typeof createCrossAssetObservationClient>
  enabled?: boolean
}): CrossAssetObservationView {
  const pageActive = usePageActive()
  const [handle, setHandle] = useState<CrossAssetObservationHandle>()
  /**
   * 句柄随客户端建/拆，**不随 enabled**：格子开关或页签切换只改「要不要读」，
   * 拆了再建会把屏幕上的读数清成加载态（切回来先闪一下圈）。
   */
  useEffect(() => {
    const next = retainCrossAssetObservation(client)
    setHandle(next)
    return () => { next.dispose(); setHandle(undefined) }
  }, [client])
  useEffect(() => { handle?.setWanted(enabled && pageActive) }, [handle, enabled, pageActive])
  const subscribe = useCallback(
    (listener: () => void) => handle?.subscribe(listener) ?? (() => undefined),
    [handle]
  )
  const read = useCallback(
    () => handle?.view() ?? emptyCrossAssetObservationView,
    [handle]
  )
  return useSyncExternalStore(subscribe, read, read)
}
