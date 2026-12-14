import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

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
 */
export function useCrossAssetObservation({
  client, enabled = true
}: {
  client: ReturnType<typeof createCrossAssetObservationClient>
  enabled?: boolean
}): CrossAssetObservationView {
  const [handle, setHandle] = useState<CrossAssetObservationHandle>()
  useEffect(() => {
    if (!enabled) return
    const next = retainCrossAssetObservation(client)
    setHandle(next)
    return () => { next.dispose(); setHandle(undefined) }
  }, [client, enabled])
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
