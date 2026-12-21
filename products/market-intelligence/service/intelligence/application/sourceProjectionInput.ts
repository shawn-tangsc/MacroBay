import {type CalendarOfficialFeedsProjectionPort, type IntelligenceCollectionOwner, type ProviderDefinition, type SourceProjectionInput } from '@capabilities/data-sources'
import {agentRegistry, allSources, panelRegistry, providerRegistry } from './providerRegistry'
import { listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import './sourceRegistryConfiguration.ts'

/**
 * 产品侧给 `settingsView` / `panelView` / `agentView` 的投影输入：站点级与源项级分开。
 *
 * 当前源项表还在 data-sources 里，这里先把两张表拆开传；源项退回产品/能力包之后，
 * 只需把 `sources` 与 `collectionOwnerBySourceId` 换成产品侧的声明，投影函数不用再改。
 */
export function productSourceProjectionInput(
  calendarOfficialFeeds?: CalendarOfficialFeedsProjectionPort
): SourceProjectionInput {
  const collectionOwnerBySourceId: Record<string, IntelligenceCollectionOwner> = {}
  for (const definition of listIntelligenceSourceDefinitions()) {
    collectionOwnerBySourceId[definition.sourceId] = definition.collectionOwner
  }
  return {
    sites: providerRegistry.map(siteOf),
    sources: allSources(),
    collectionOwnerBySourceId,
    agents: agentRegistry,
    panels: panelRegistry,
    ...(calendarOfficialFeeds === undefined ? {} : { calendarOfficialFeeds })
  }
}

function siteOf(provider: ProviderDefinition): SourceProjectionInput['sites'][number] {
  const { sources, ...site } = provider
  const credentialSource = (site.credentialSourceId === undefined
    ? undefined
    : sources.find((candidate) => candidate.sourceId === site.credentialSourceId))
    ?? sources.find((candidate) => candidate.collection === 'adapter')
  return credentialSource === undefined
    ? site
    : { ...site, credentialSourceId: credentialSource.sourceId }
}
