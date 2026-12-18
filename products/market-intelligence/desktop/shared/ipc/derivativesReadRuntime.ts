import type { DerivativesReadRuntime } from '@capabilities/derivatives/ui'

import { intelligenceFuturesCrowdingClient } from './intelligenceFuturesCrowdingClient'
import { intelligenceCockpitExtrasClient } from './intelligenceCockpitExtrasClient'

/**
 * 合约读数 hooks 的运行时端口（产品挂载处注入）。
 *
 * 能力包只认 `{ client }` 这个结构，不认识 IPC；这里是全产品唯一把真实客户端接上去的地方。
 * 换客户端只改这一行，包内一行不动。测试可以传一份纯桩，不必挂 IPC。
 */
export const derivativesReadRuntime: DerivativesReadRuntime = Object.freeze({
  client: intelligenceFuturesCrowdingClient,
  extrasClient: intelligenceCockpitExtrasClient
})
