/**
 * 期权偏斜采集运行时的跨入口控制面：连接探针与源开关回调。
 *
 * 单独成轻模块（只依赖纯常量），公开入口 `index.ts` 可直接导出，不会把采集运行时的
 * node 依赖带进渲染层闭包。
 */
import { optionSkewPolicy } from '../option-skew/optionSkewPolicy'

export type OptionSkewProbe = () => Promise<
  Readonly<{ state: 'available' } | { state: 'unavailable'; failureCode: string }>
>

type OptionSkewSyncable = Readonly<{
  sync: (options?: Readonly<{ collectNow?: boolean }>) => void
}>

let activeWiring: OptionSkewSyncable | undefined
let activeProbe: OptionSkewProbe | undefined

export function setConfiguredOptionSkewControl(
  next: Readonly<{ wiring?: OptionSkewSyncable; probe?: OptionSkewProbe }>
): void {
  if ('wiring' in next) activeWiring = next.wiring
  if ('probe' in next) activeProbe = next.probe
}

export function clearConfiguredOptionSkewControl(): void {
  activeWiring = undefined
  activeProbe = undefined
}

/** 当前期权偏斜采集器的连接探针（数据源设置页「测试连接」用；连上后由统一装配接给源服务）。 */
export function sentimentOptionSkewProbe(): OptionSkewProbe | undefined {
  return activeProbe
}

/**
 * 源开关变化的通知口（统一 data-sources 的源开关回调接这一处）：
 * `deribit-options` 一拨就排期/撤期，并在打开时立刻跑一轮（这一轮就是真探测）。
 */
export function sentimentOnSourceEnabledChanged(sourceId: string): void {
  if (sourceId !== optionSkewPolicy.sourceId) return
  activeWiring?.sync({ collectNow: true })
}
