import {
  INTELLIGENCE_DATA_CHANGED_EVENT,
  parseIntelligenceDataChanged,
  type IntelligenceDataChangedPayload
} from '../../contracts/intelligenceDataChangedEvent'

/**
 * 产品事件通道的订阅口（由产品侧按自己的产品 id 绑定；能力包不认识产品 id）。
 * 事件名之外不需要别的参数：事件广播只承载「哪些面板、哪些源」。
 */
export type IntelligenceDataChangedSubscribe = (
  event: string,
  listener: (data: unknown) => void
) => () => void

/**
 * 「采集写了库」的订阅口：形状解析在契约里，读方只拿一份可信载荷。
 *
 * **订阅在发起读、持有那份读数的那个 hook 里**，不在卡片里：订阅数等于「谁发起了读」的个数，
 * 不是「谁显示了数据」的个数。重复投递由读方同一次渲染合并（见各读口的 `revision`）。
 * 宿主没有这条通道时**什么也不订**（不报错、不重试）：这是刷新信号，不是数据读口。
 */
export function subscribeIntelligenceDataChanged(
  listener: (payload: IntelligenceDataChangedPayload) => void,
  subscribe?: IntelligenceDataChangedSubscribe
): () => void {
  if (subscribe === undefined) return () => {}
  return subscribe(INTELLIGENCE_DATA_CHANGED_EVENT, (raw) => {
    const payload = parseIntelligenceDataChanged(raw)
    if (payload !== undefined) listener(payload)
  })
}
