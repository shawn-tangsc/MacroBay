/**
 * 产品旧路径转发壳（2026-12-20）：凭据探针已迁入
 * `capabilities/data-sources/application/credentialedProviderProbes.ts`。
 *
 * 站点底座只留自有 0xRouter/Narwhal；TwelveData、RealMarketAPI、FRED、CryptoETF 四家的探针
 * 留在各自能力包，由产品装配 `intelligenceSourcesService` 以 provider 列表注入。
 */
export {
  CREDENTIAL_PROBE_MAX_BODY_BYTES,
  createCredentialedProviderProbes,
  narwhalOutcome,
  type CredentialedProviderProbe,
  type CredentialedProviderProbeDeps,
  type CredentialedProviderProbeSource,
  type CredentialProbeFailureCode,
  type CredentialProbeOutcome
} from '@capabilities/data-sources'
export { twelveDataOutcome, twelveDataUsageUrl } from '@capabilities/market-watch'
