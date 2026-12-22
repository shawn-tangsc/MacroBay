import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageVisibilityPaused } from '@platform/ui/shell/PageActivationContext'

import type { PanelId } from '../application/providerRegistryTypes'
import {
  subscribeIntelligenceDataChanged,
  type IntelligenceDataChangedPayload,
  type IntelligenceDataChangedSubscribe
} from '@capabilities/data-sources/browser'
import type { ProductEventSubscribe } from '@platform/desktop/ipc/productsInvoke'
import { useVisibleInterval } from '@platform/ui/shell/useVisibleInterval'

/** 兜底轮询的间隔：信号全丢时的最坏陈旧上限（这些数据都是分钟级事实）。 */
export const dataChangeFallbackIntervalMs = 5 * 60_000

/**
 * 「采集写了库」在一个面板上的重读计数。
 *
 * 一处订阅、一处重读：读口由谁发起、谁持有那份 state，谁调这个 hook。卡片只拿 `revision`
 * 当输入，不自己订阅、不写「我依赖哪些源」的映射——那层映射在发射端按注册表算。
 *
 * - 命中 `panel` 才 +1，其余面板的事件一概不理会（不重读、不 setState）；
 * - 同一次渲染里到几条只算一次（React 批处理），所以重复投递不会发起两轮并发读；
 * - 兜底 5 分钟一轮，只在页面可见时走。
 */
export function useDataChangeRevision(input: Readonly<{
  /** 事件通道按当前产品绑定，由调用方注入；能力层不写死产品 id。 */
  productId: string
  panel: PanelId
  /** 用例注入的订阅口；真实宿主走产品事件通道。 */
  subscribe?: ProductEventSubscribe
}>): number {
  const [revision, setRevision] = useState(0)
  const bump = useCallback(() => { setRevision(current => current + 1) }, [])
  const { panel, productId, subscribe } = input
  /**
   * **看不见就不重读**（2026-12-12 用户报「打开 AI 页很卡」）。
   *
   * 这个订阅是**事件驱动**的，之前不看页签是否激活：把情报页切到后台（页签 hidden），
   * 每次采集写库照样 bump → 整块面板重读 IPC 并重渲染（含图表 setOption），
   * 于是「打开 AI 页仍在烧 19% CPU」。
   *
   * 现在：不可见时只记「错过了」，不 setState；重新可见时补一次（等价于那期间的一条）。
   * 恢复可见不会清 state、不会丢读数——只是把重读合并成一次。
   */
  const paused = usePageVisibilityPaused()
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  const missedRef = useRef(false)

  /** 产品事件通道由产品侧按自己的产品 id 绑定；能力包只认事件名与载荷形状。 */
  const subscribeEvent = useCallback<IntelligenceDataChangedSubscribe>((event, listener) => {
    if (subscribe !== undefined) return subscribe(productId, event, listener)
    const products = typeof window === 'undefined' ? undefined : window.platform?.products
    return typeof products?.onEvent === 'function' ? products.onEvent(productId, event, listener) : () => {}
  }, [productId, subscribe])

  useEffect(() => subscribeIntelligenceDataChanged((payload: IntelligenceDataChangedPayload) => {
    if (!payload.panels.includes(panel)) return
    if (pausedRef.current) {
      missedRef.current = true
      return
    }
    setRevision(current => current + 1)
  }, subscribeEvent), [panel, subscribeEvent])

  useEffect(() => {
    if (paused || !missedRef.current) return
    missedRef.current = false
    setRevision(current => current + 1)
  }, [paused])

  useVisibleInterval(dataChangeFallbackIntervalMs, bump)

  return revision
}
