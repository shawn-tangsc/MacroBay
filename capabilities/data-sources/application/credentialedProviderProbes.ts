import { getPlatformFetch } from '@platform/network/platformFetch'

import type { CredentialProbeOutcome } from '../contracts/credentialProbe'
import type { CredentialProbeFailureCode } from '../schema/credentialProbeFailureCode'
import type { SourceRequestGovernancePolicy } from '../schema/intelligenceSource'
import { narwhalCalendarProbeUrl, narwhalSourcePolicy } from './narwhalSourcePolicy'
import { createSourceRequestGovernanceQueue } from './sourceRequestGovernance'
import { probeZeroXRouterConnection } from './zeroXRouterConnectionProbe'
import { isSafeZeroXRouterApiKey, zeroXRouterSourcePolicy } from './zeroXRouterSourcePolicy'

export type { CredentialProbeFailureCode } from '../schema/credentialProbeFailureCode'
export type { CredentialProbeOutcome } from '../contracts/credentialProbe'

/**
 * The failure vocabulary shared by every credentialed provider result. It carries no provider
 * detail and no credential material, so it is safe to hand to the renderer as-is.
 */

/**
 * One entry per provider that owns a credential. A provider registers here instead of growing the
 * service with another `sourceId === ...` branch: `isValidCredentialShape` rejects a malformed key
 * before any request is made, and `probe` is the one real request the provider accepts as proof.
 */
export type CredentialedProviderProbe = Readonly<{
  isValidCredentialShape: (credentialDraft: string) => boolean
  probe: (apiKey: string) => Promise<CredentialProbeOutcome>
}>

/**
 * 由装配层注入的其他能力凭据探针（data-sources 站点底座不反向 import 能力包）。
 *
 * 站点底座自有 0xRouter / Narwhal；其余站点（TwelveData、RealMarketAPI、FRED、CryptoETF）的
 * 探针与策略留在各自能力包，由产品装配把这条列表传进来。`requestGovernancePolicy` 给了就走
 * 共享请求治理队列（缺队列或未给政策时直接调 `probe`）。
 */
export type CredentialedProviderProbeSource = Readonly<{
  sourceId: string
  isValidCredentialShape: (credentialDraft: string) => boolean
  probe: (
    apiKey: string,
    deps: Readonly<{ platformFetch?: typeof fetch; maxBodyBytes: number }>
  ) => Promise<CredentialProbeOutcome>
  requestGovernancePolicy?: SourceRequestGovernancePolicy
}>

export type CredentialedProviderProbeDeps = Readonly<{
  requestGovernanceQueue?: ReturnType<typeof createSourceRequestGovernanceQueue>
  platformFetch?: typeof fetch
  /** 其他能力公开入口提供的探针；顺序决定 Map 中的注册顺序（Narwhal 始终最后）。 */
  providers?: readonly CredentialedProviderProbeSource[]
}>

/** A credential probe answers with a receipt, not a dataset; anything larger is not an answer. */
export const CREDENTIAL_PROBE_MAX_BODY_BYTES = 512 * 1024

export function createCredentialedProviderProbes(
  deps: CredentialedProviderProbeDeps
): ReadonlyMap<string, CredentialedProviderProbe> {
  const entries: Array<readonly [string, CredentialedProviderProbe]> = [
    [zeroXRouterSourcePolicy.sourceId, zeroXRouterProbe(deps)],
    ...(deps.providers ?? []).map(source =>
      [source.sourceId, injectedProviderProbe(source, deps)] as const
    ),
    [narwhalSourcePolicy.sourceId, narwhalProbe(deps)]
  ]
  return new Map(entries)
}

function injectedProviderProbe(
  source: CredentialedProviderProbeSource,
  deps: CredentialedProviderProbeDeps
): CredentialedProviderProbe {
  return {
    isValidCredentialShape: source.isValidCredentialShape,
    async probe(apiKey) {
      const run = () => source.probe(apiKey, {
        ...(deps.platformFetch === undefined ? {} : { platformFetch: deps.platformFetch }),
        maxBodyBytes: CREDENTIAL_PROBE_MAX_BODY_BYTES
      })
      if (source.requestGovernancePolicy === undefined || deps.requestGovernanceQueue === undefined) {
        return run()
      }
      try {
        const result = await deps.requestGovernanceQueue.enqueue({
          sourceId: source.sourceId,
          policy: source.requestGovernancePolicy,
          apiKey,
          intent: 'user',
          run
        })
        return result.state === 'succeeded' ? { state: 'succeeded' } : safeProbeFailure(result.failureCode)
      } catch {
        // A governance refusal and a transport refusal are the same safe answer to the reader.
        return safeProbeFailure('response-unavailable')
      }
    }
  }
}

/**
 * Narwhal：一次日历请求回答三件事——key 有效、日历权限在、返回是 JSON。
 *
 * 结构判定只到「是 JSON 对象或数组」为止：更细的字段形状归采集器的解析器，探针不做第二套解析
 * （两套解析迟早对不上，而探针只需要一张收据）。`402` 有自己的码：额度用尽不是套餐不含。
 */
function narwhalProbe(deps: CredentialedProviderProbeDeps): CredentialedProviderProbe {
  return {
    isValidCredentialShape: (credentialDraft) => {
      const trimmed = credentialDraft.trim()
      return trimmed.length > 0 && trimmed.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(trimmed)
    },
    async probe(apiKey) {
      const platformFetch = deps.platformFetch ?? resolvePlatformFetch()
      if (!platformFetch) return safeProbeFailure('transport-unavailable')
      let response: Response
      try {
        response = await platformFetch(narwhalCalendarProbeUrl(), {
          method: 'GET',
          headers: {
            accept: 'application/json',
            [narwhalSourcePolicy.authHeader]: `${narwhalSourcePolicy.authScheme} ${apiKey.trim()}`
          },
          signal: AbortSignal.timeout(narwhalSourcePolicy.timeoutMs)
        })
      } catch {
        return safeProbeFailure('transport-unavailable')
      }
      const refusal = narwhalOutcome(response.status)
      if (refusal) return refusal
      let bodyText: string
      try {
        bodyText = await response.text()
      } catch {
        return safeProbeFailure('transport-unavailable')
      }
      if (bodyText.length > CREDENTIAL_PROBE_MAX_BODY_BYTES) return safeProbeFailure('response-unavailable')
      const body = parseJson(bodyText)
      if (body === undefined) return safeProbeFailure('response-unavailable')
      if (typeof body !== 'object' || body === null) return safeProbeFailure('response-shape-invalid')
      return { state: 'succeeded' }
    }
  }
}

/**
 * 状态码 → 失败码。三档必须分开：`401` 是 key 填错或失效，`402` 是**额度用尽**（这个月没了），
 * `429` 是限速（等一会儿再来）。都报「连接失败」的话，读者和我们都不知道该改哪儿。
 *
 * `403` 留 `plan-restricted`：key 是好的，但这个端点不在当前订阅里。
 */
export function narwhalOutcome(httpStatus: number): CredentialProbeOutcome | undefined {
  if (httpStatus === 401) return safeProbeFailure('credential-invalid')
  if (httpStatus === 402) return safeProbeFailure('credits-exhausted')
  if (httpStatus === 403) return safeProbeFailure('plan-restricted')
  if (httpStatus === 429) return safeProbeFailure('rate-limited')
  if (httpStatus >= 200 && httpStatus < 300) return undefined
  return safeProbeFailure('response-unavailable')
}

function zeroXRouterProbe(deps: CredentialedProviderProbeDeps): CredentialedProviderProbe {
  return {
    isValidCredentialShape: isSafeZeroXRouterApiKey,
    async probe(apiKey) {
      if (!deps.requestGovernanceQueue) return safeProbeFailure('response-unavailable')
      try {
        const result = await deps.requestGovernanceQueue.enqueue({
          sourceId: zeroXRouterSourcePolicy.sourceId,
          policy: zeroXRouterSourcePolicy.requestGovernance,
          apiKey,
          intent: 'user',
          run: () => probeZeroXRouterConnection(apiKey)
        })
        return result.state === 'succeeded' ? { state: 'succeeded' } : safeProbeFailure(result.failureCode)
      } catch {
        // A governance refusal and a transport refusal are the same safe answer to the reader.
        return safeProbeFailure('response-unavailable')
      }
    }
  }
}

function safeProbeFailure(failureCode: CredentialProbeFailureCode): CredentialProbeOutcome {
  return Object.freeze({ state: 'failed' as const, failureCode })
}

function resolvePlatformFetch(): typeof fetch | undefined {
  try {
    return getPlatformFetch()
  } catch {
    return undefined
  }
}

function parseJson(bodyText: string): unknown {
  try {
    return JSON.parse(bodyText) as unknown
  } catch {
    return undefined
  }
}
