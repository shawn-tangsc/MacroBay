import type { SecretOwnerScope } from '../../secrets/secretVaultTypes'
import type { ModelProvider } from './modelProviderTypes'

/**
 * 模型供应商存储的**策略常量**（纯声明，不含流程）：凭据命名空间、轮换代次、孤儿日志容量、
 * 只读视图的字段白名单、连接就绪判据。
 *
 * 为什么单独一个文件：`providerStore.ts` 已经贴着体量门禁，而这一块只在改口径时才需要读。
 * 由 store 重新导出，调用方的引用路径不变。
 */
export const ProviderSecretMetadataPolicy = {
  owner: {
    ownerType: 'platform',
    ownerId: 'ai-providers',
    namespace: 'api-key'
  } satisfies SecretOwnerScope,
  migrationState: 'vault-backed',
  storageVersion: 1
} as const

export const ProviderSecretRotationPolicy = {
  generationPrefix: 'generation-',
  firstGeneration: 1
} as const

export const ProviderGenerationCutoverPolicy = {
  owner: 'platform/ai/providers',
  mutation: 'single-store-queue',
  failure: 'keep-last-committed-metadata'
} as const

export const ProviderOrphanJournalPolicy = {
  owner: 'platform/ai/providers',
  source: 'provider metadata secretOrphans',
  field: 'secretOrphans',
  maxEntries: 32,
  failure: 'reject-secret-changing-mutation-and-retain-records',
  testBoundary: 'providerStore orphan recovery and capacity tests'
} as const

export const ProviderOrphanJournalOverCapacityPolicy = {
  owner: 'platform/ai/providers',
  source: 'historical owner-scoped provider secret orphan journal',
  default: 'attempt one fixed cleanup batch before allowing secret-changing mutations',
  failure: 'provider-secret-orphan-journal-full',
  testBoundary: 'providerStore historical orphan recovery tests'
} as const

export const ProviderVaultUnavailablePolicy = {
  errorCode: 'provider-secret-vault-unavailable'
} as const

export const ProviderSecretCiphertextPresencePolicy = {
  owner: 'platform/ai/providers',
  source: 'vault.exists for each persisted provider ref',
  failure: 'mark-only-that-provider-unavailable-without-decrypting-or-validating',
  testBoundary: 'providerStore ciphertext presence listing tests'
} as const

export const ProviderCurrentFormatPolicy = {
  owner: 'platform/ai/providers',
  source: 'persisted provider metadata load',
  default: 'ignore plaintext apiKey fields and retain only vault-backed metadata',
  failure: 'unconfigured without vault access',
  testBoundary: 'providerStore legacy fixture no-vault-I/O tests',
  retainsVaultMetadata(provider: Pick<ModelProvider, 'apiKeyRef'>): boolean {
    return Boolean(provider.apiKeyRef)
  }
} as const

export const ProviderRendererSafeViewPolicy = {
  withheldFields: ['apiKey', 'apiKeyRef', 'apiKeyAvailability', 'apiKeyMigrationState', 'apiKeyStorageVersion']
} as const

export const ProviderReadinessPolicy = {
  isReady(input: { enabled: boolean; baseUrl: string; hasVaultBackedKey: boolean }): boolean {
    return Boolean(input.enabled && input.baseUrl.trim() && input.hasVaultBackedKey)
  }
} as const
