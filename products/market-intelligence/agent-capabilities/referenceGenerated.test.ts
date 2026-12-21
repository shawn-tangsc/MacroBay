import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { renderReference } from '../../../scripts/agentCapabilityReference'
import { buildPlatformCapabilityCatalog } from '@platform/ai/product-tools'

const allIntelligenceAgentCapabilities = buildPlatformCapabilityCatalog({ productId: 'market-intelligence' })

/**
 * 守卫：**目录改了、生成物没更，就红。**
 *
 * 判据是「用同一份渲染实现重新生成一次，与树上的逐字相同」——不是比对某个数字。
 * 数字能对上、条目漏了一条的生成物，照样会让模型读到的工具说明与真实工具不一致，
 * 而且没有任何东西会报错（2026-12-05 真出过：reference.md 还写着 31 个工具，实际 37 个）。
 */
describe('工具参考（模型读的那份）必须与目录逐字一致', () => {
  it('重新渲染一次与磁盘上的文件完全相同', () => {
    const path = resolve(__dirname, '../../../capabilities/data-sources/skills/intelligence-ops/reference.md')
    const onDisk = readFileSync(path, 'utf8')
    expect(renderReference(allIntelligenceAgentCapabilities)).toBe(onDisk)
  })

  it('六条新放出的能力都在生成物里（防止生成物落后于目录）', () => {
    const path = resolve(__dirname, '../../../capabilities/data-sources/skills/intelligence-ops/reference.md')
    const onDisk = readFileSync(path, 'utf8')
    for (const id of [
      'get_capital_conditions_snapshot',
      'get_fear_greed_snapshot',
      'get_funding_rate_history',
      'get_open_interest_history',
      'get_market_divergence',
      'get_sentiment_options_card'
    ]) {
      expect(onDisk).toContain(id)
    }
  })
})
