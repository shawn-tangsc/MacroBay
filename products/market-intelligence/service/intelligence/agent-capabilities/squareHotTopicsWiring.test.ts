import { describe, expect, it } from 'vitest'

import { marketIntelligenceProductManifest } from '../../../product.manifest'
import { intelligenceAgentCapabilities } from './capabilityCatalog'
import { capabilityTools } from '@capabilities/generated/capabilityTools'
import { handleGetSquareHotTopics, SQUARE_HOT_TOPICS_NOT_CAPTURED, setSquareHotTopicsReader } from '@capabilities/intelligence'

/**
 * 接线验收（Chief 2026-12-06）：**工具真的要出现在 agent 能看到的清单里**，不只是声明了一个文件。
 *
 * 三处必须同时有：能力目录条目（描述带粒度与最大滞后）、manifest 工具表、handler 适配。
 * 删掉任何一处都要红——只加一处会在注册表一致性审计里被抓，但这里先让它红得更直接。
 */
describe('get_square_hot_topics 的接线', () => {
  it('is declared by the intelligence capability with the cadence and lag limits in its description', () => {
    const capability = capabilityTools.find((entry) => entry.toolName === 'get_square_hot_topics')
    expect(capability).toBeDefined()
    expect(capability?.capabilityId).toBe('intelligence')
    expect(capability?.metadata.readOnly).toBe(true)
    // 模型会把它当实时行情用，所以粒度与最大滞后必须写在描述里。
    expect(capability?.metadata.description).toContain('30 分钟')
    expect(capability?.metadata.description).toContain('最多滞后一个周期')
    // 过期不给数字：描述里必须说清，否则模型会拿旧榜推断盘中变化。
    expect(capability?.metadata.description).toContain('expired')
  })

  it('is no longer listed as a product tool; the capability declaration owns it', () => {
    const tool = marketIntelligenceProductManifest.tools?.find((entry) => (entry.id as string) === 'get_square_hot_topics')
    expect(tool).toBeUndefined()
    expect(intelligenceAgentCapabilities.some((entry) => entry.id === 'get_square_hot_topics')).toBe(false)
    expect(marketIntelligenceProductManifest.productAgentTools?.some((entry) => entry.toolName === 'get_square_hot_topics')).toBe(false)
  })

  it('answers with a named code when nothing was ever captured, and with the three fields when there is data', async () => {
    setSquareHotTopicsReader(undefined)
    await expect(handleGetSquareHotTopics()).rejects.toMatchObject({ code: SQUARE_HOT_TOPICS_NOT_CAPTURED })

    setSquareHotTopicsReader(() => ({
      capture: {
        capturedAt: '2026-12-06T06:00:00.000Z',
        sourcePage: 'https://www.binance.com/en/square/trends',
        items: [{ rank: 1, topicTag: '#BTCBottom', topicUrl: 'https://www.binance.com/en/square/hashtag/BTCBottom' }]
      },
      stale: false
    }))
    await expect(handleGetSquareHotTopics()).resolves.toMatchObject({
      capturedAt: '2026-12-06T06:00:00.000Z',
      stale: false
    })
    setSquareHotTopicsReader(undefined)
  })
})
