import { describe, expect, it } from 'vitest'

import { POST_RUN_SOURCE_IPC_METHODS } from '@capabilities/we-media'
import { marketIntelligenceProductManifest } from './product.manifest'

/**
 * 发帖记录只读方法必须出现在产品的 serviceRoutes 清单里：
 * 漏登记时 seal 会拒绝启动（启动即崩），只有用户会撞到，所以由产品侧用例替用户撞。
 */
describe('market-intelligence post run source IPC route', () => {
  it('declares the post run source read method in serviceRoutes', () => {
    const declared = marketIntelligenceProductManifest.serviceRoutes.map((entry) => entry.method)
    expect(declared).toContain(POST_RUN_SOURCE_IPC_METHODS.postRunSource)
  })
})
