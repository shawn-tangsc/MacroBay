import { describe, expect, it } from 'vitest'

import {auditSourceRegistries, reportSourceSiteUsage, type RegistryAuditInput } from '@capabilities/data-sources'
import { allSources, configuredProviderRegistry } from '@capabilities/data-sources/browser'
import { listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import { calendarFeedRegistry } from '@capabilities/event-watch'

const providerRegistry = configuredProviderRegistry().providerRegistry

/**
 * 三表交叉审计（设计 §3.4.1）：审计函数在 data-sources 里是参数化的，不认识任何能力包；
 * 这里在产品侧把站点/源项/日历 feed 三份声明拼起来跑真实注册表回归。
 */
function liveRegistries(): RegistryAuditInput {
  return {
    sites: providerRegistry.map((provider) => provider.providerId),
    catalog: listIntelligenceSourceDefinitions().map((source) => ({
      sourceId: source.sourceId,
      ...(source.readiness ? { readiness: source.readiness } : {}),
      visibility: source.visibility,
      supportsRunNow: source.supportsRunNow
    })),
    providers: allSources().map((source) => ({
      sourceId: source.sourceId,
      providerId: source.providerId,
      readiness: source.readiness,
      visibility: source.visibility,
      capabilities: { runNow: source.capabilities.runNow },
      ...(source.adapterRef ? { adapterRef: source.adapterRef } : {})
    })),
    feeds: Object.values(calendarFeedRegistry).map((feed) => ({ feedId: feed.feedId, providerId: feed.providerId }))
  }
}

describe('source registry consistency', () => {
  it('keeps the three registries agreeing on every source', () => {
    expect(auditSourceRegistries(liveRegistries())).toEqual([])
  })

  it('catches an adapterRef that points at no catalog entry', () => {
    const registries = liveRegistries()
    const broken: RegistryAuditInput = {
      ...registries,
      providers: registries.providers.map((source) => source.sourceId === 'realmarketapi-market' ? { ...source, adapterRef: 'ghost-adapter' } : source)
    }
    expect(auditSourceRegistries(broken)).toContainEqual(expect.objectContaining({ code: 'adapter-ref-missing', sourceId: 'realmarketapi-market' }))
  })

  it('catches a calendar feed that no provider lists', () => {
    const registries = liveRegistries()
    const broken: RegistryAuditInput = { ...registries, providers: registries.providers.filter((source) => source.sourceId !== 'macro-calendar-bls') }
    expect(auditSourceRegistries(broken)).toContainEqual(expect.objectContaining({ code: 'calendar-feed-unregistered', sourceId: 'macro-calendar-bls' }))
  })

  it('catches a capability stated only on one side', () => {
    const registries = liveRegistries()
    const broken: RegistryAuditInput = {
      ...registries,
      providers: registries.providers.map((source) => source.sourceId === 'fred-rates-liquidity' ? { ...source, capabilities: { runNow: 'none' } } : source)
    }
    expect(auditSourceRegistries(broken)).toContainEqual(expect.objectContaining({ code: 'run-now-disagreement', sourceId: 'fred-rates-liquidity' }))
  })

  it('reports zero-use sites without failing the audit', () => {
    const registries = liveRegistries()
    const withOrphan: RegistryAuditInput = { ...registries, sites: [...(registries.sites ?? []), 'unused-site'] }
    expect(auditSourceRegistries(withOrphan)).toEqual([])
    const report = reportSourceSiteUsage(withOrphan)
    expect(report.orphanSites).toContain('unused-site')
    expect(report.usesBySite['unused-site']).toBe(0)
  })
})
