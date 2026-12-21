/**
 * 产品侧薄装配：来源服务机制（`createIntelligenceSourcesService`）已迁入
 * `capabilities/data-sources/application/intelligenceSourcesService.ts`；这里只注入本产品的装配绑定：
 * 产品 id、连接探测、带凭据供应商探测表、产品自有作业排期同步、适配器查找、源作业归属与默认读口注册。
 */
import {
  createCredentialedProviderProbes,
  createDefaultProfileForDefinition as createDefaultProfileForDefinitionBase,
  createIntelligenceSourcesService as createBase,
  createSourceRequestGovernanceQueue,
  type CredentialedProviderProbeSource,
  type IntelligenceSourcesService as BaseService,
  type IntelligenceSourcesServiceDeps as BaseDeps,
  type SourceConnectionProbeDeps,
  type SourceConnectionTestResult
} from '@capabilities/data-sources'
import {
  isSafeRealMarketApiKey,
  isSafeTwelveDataApiKey,
  macroMarketPolicy,
  probeRealMarketApiConnection,
  probeTwelveDataConnection,
  realMarketApiConnectionProbePolicy,
  syncSourceOwnedJobSchedules
} from '@capabilities/market-watch'
import {
  fredRatesConnectionProbePolicy,
  isSafeFredRatesApiKey,
  probeFredRatesConnection
} from '@capabilities/macro-research'
import { cryptoEtfSourcePolicy, probeCryptoEtfConnection } from '@capabilities/funds-ledger'

import { getIntelligenceAdapter } from '../service/intelligence/adapters/adapterRegistry'
import { probeIntelligenceSourceConnection } from './intelligenceSourceConnectivity'
import { projectJobRegistration } from '../service/intelligence/application/sourceJobRegistration'
import '../service/intelligence/application/sourceServices'

export type IntelligenceSourcesService = BaseService & Readonly<{
  /** 期权偏斜采集器的探针：`bootstrap` 在装配完采集运行时后绑定。 */
  setOptionSkewProbe(probe?: () => Promise<Readonly<{ state: 'available' } | { state: 'unavailable'; failureCode: string }>>): void
}>

export type IntelligenceSourcesServiceDeps = Omit<
  BaseDeps,
  'productId' | 'probeConnection' | 'credentialedProviderProbes' | 'syncSourceOwnedSchedules' | 'sourceConnectionProbes' | 'hasAdapter' | 'projectJobRegistration'
> & Readonly<{
  requestGovernanceQueue?: ReturnType<typeof createSourceRequestGovernanceQueue>
  /** Proxy-aware platform transport for credentialed-provider probes; defaults to the platform fetch. */
  platformFetch?: typeof fetch
}>

/** 其他能力公开入口提供的带凭据供应商探针（站点底座只留自有 0xRouter/Narwhal）。 */
function productCredentialedProviderSources(): readonly CredentialedProviderProbeSource[] {
  return [
    {
      sourceId: macroMarketPolicy.sourceId,
      isValidCredentialShape: isSafeTwelveDataApiKey,
      probe: (apiKey, deps) => probeTwelveDataConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch })
    },
    {
      sourceId: realMarketApiConnectionProbePolicy.sourceId,
      isValidCredentialShape: isSafeRealMarketApiKey,
      probe: (apiKey, deps) => probeRealMarketApiConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch })
    },
    {
      sourceId: fredRatesConnectionProbePolicy.sourceId,
      isValidCredentialShape: isSafeFredRatesApiKey,
      probe: (apiKey, deps) => probeFredRatesConnection(apiKey, {
        ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
        maxBodyBytes: deps.maxBodyBytes
      })
    },
    {
      sourceId: cryptoEtfSourcePolicy.sourceId,
      isValidCredentialShape: (credentialDraft) => {
        const trimmed = credentialDraft.trim()
        return trimmed.length > 0 && trimmed.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(trimmed)
      },
      probe: (apiKey, deps) => probeCryptoEtfConnection(apiKey, deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
      requestGovernancePolicy: cryptoEtfSourcePolicy.requestGovernance
    }
  ]
}

export function createIntelligenceSourcesService(deps: IntelligenceSourcesServiceDeps): IntelligenceSourcesService {
  const sourceConnectionProbes = new Map<string, () => Promise<Readonly<{ ok: boolean }>>>()
  if (deps.capitalConditions !== undefined) {
    const probe = deps.capitalConditions.probe
    sourceConnectionProbes.set('defillama-stablecoins', async () => ({ ok: (await probe())?.ok === true }))
  }
  const base = createBase({
    ...deps,
    productId: 'market-intelligence',
    probeConnection: (config, probeDeps?: SourceConnectionProbeDeps): Promise<SourceConnectionTestResult> =>
      probeIntelligenceSourceConnection(config, probeDeps),
    credentialedProviderProbes: createCredentialedProviderProbes({
      ...(deps.requestGovernanceQueue === undefined ? {} : { requestGovernanceQueue: deps.requestGovernanceQueue }),
      ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
      providers: productCredentialedProviderSources()
    }),
    syncSourceOwnedSchedules: input => syncSourceOwnedJobSchedules(input),
    sourceConnectionProbes,
    hasAdapter: sourceId => Boolean(getIntelligenceAdapter(sourceId)),
    projectJobRegistration
  })
  return {
    ...base,
    setOptionSkewProbe(probe) {
      base.setSourceConnectionProbe('deribit-options', async () => {
        const outcome = probe === undefined ? undefined : await probe()
        return { ok: outcome?.state === 'available' }
      })
    }
  }
}

export function createDefaultProfileForDefinition(sourceId: string) {
  return createDefaultProfileForDefinitionBase(sourceId)
}
