import { describe, expect, it } from 'vitest'

import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import '../../../application/sourceRegistryConfiguration.ts'
import {getSource } from '../../../application/providerRegistry'
import { createDefaultSourceProfile, resolveRuntimeConfig } from '../../../application/sourceServices'
import { NEWS_SENTIMENT_SOURCE_IDS } from '@capabilities/intelligence'

/**
 * 用户 2026-11-26：免费的舆情源要进「默认打开」，新装第一次启动就能直接用，不用先去设置里逐个打开。
 *
 * 「默认开」的判据只有一条，在 `isDefaultEnabledDefinition`：免钥匙 + 已就绪 + 不是维护备用。
 * 这里钉的是**这条判据对每个舆情源都成立**——某天有人给某个源补一个 `maintenanceOnly`、改 readiness
 * 或换成要密钥的 authMode，它就会静默地变成默认关：新装的读者看到的是「一个舆情源都没有」，
 * 而不是一句报错。
 */
describe('news sentiment sources are ready to use on a fresh install', () => {
  it.each(NEWS_SENTIMENT_SOURCE_IDS)('%s is free, live and default-enabled', (sourceId) => {
    const definition = getIntelligenceSourceDefinition(sourceId)
    expect(definition, `${sourceId} 必须在来源目录里注册`).toBeDefined()
    if (!definition) return
    // 要密钥的源默认关是对的（没配密钥开着也采不到），所以舆情源必须都是免钥匙的。
    expect(definition.authMode).toBe('none')
    expect(definition.readiness).toBe('live')
    expect(getSource(sourceId)?.maintenanceOnly ?? false).toBe(false)

    const profile = createDefaultSourceProfile(definition)
    expect(profile.enabled).toBe(true)

    // 光「存了个 enabled」不够：通用运行时还要真的排上采集，否则开关是开的、却没有下一轮。
    const config = resolveRuntimeConfig({ definition, profile })
    expect(config.enabled).toBe(true)
    expect(config.desiredRuntimeState).toBe('polling')
    expect(config.pollingIntervalSec).toBeGreaterThan(0)
  })

  it('free alone is not enough: a maintenance-only source stays off', () => {
    // 用户 2026-11-12 对「免费、但今天没有读者可见产出」的源（以太坊基金会博客、交易所状态页）另行定了默认不启动。
    // 这条反向判据保证上面那条不会被读成「所有免费源一律默认开」。
    const definition = getIntelligenceSourceDefinition('ethereum-foundation-blog')
    expect(definition?.authMode).toBe('none')
    expect(definition?.readiness).toBe('live')
    expect(getSource('ethereum-foundation-blog')?.maintenanceOnly).toBe(true)
    expect(createDefaultSourceProfile(definition!).enabled).toBe(false)
  })
})
