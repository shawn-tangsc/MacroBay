import type { FootprintDensityResult } from '../../contracts/footprintDensity'
import type { CockpitExtraProps } from '../cockpit/cockpitExtraData'
import type { LiquidationMapReferenceResult } from '../../contracts/liquidationMapReference'
import type { LongShortRatioResult } from '../../contracts/longShortRatio'

/**
 * 读数 hooks 的**注入端口**：能力包不认识渲染层的 IPC 客户端，只认这份结构。
 *
 * 产品挂载处把 `intelligenceFuturesCrowdingClient` 包成 `{ client }` 传进来（结构类型，不需要适配器）；
 * 测试可以传一份纯桩，不用挂 IPC。三个方法各自一个三态出口，与契约一一对应。
 */
export type DerivativesCrowdingClient = Readonly<{
  queryLongShortRatio: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LongShortRatioResult>
  queryFootprintDensity: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<FootprintDensityResult>
  queryLiquidationMapReference: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LiquidationMapReferenceResult>
}>

export type DerivativesExtrasClient = Readonly<{
  queryCockpitExtras: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<CockpitExtraProps>
}>

export type DerivativesReadRuntime = Readonly<{
  client: DerivativesCrowdingClient
  extrasClient: DerivativesExtrasClient
}>
