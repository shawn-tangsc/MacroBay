/**
 * 只读端点调用与连接探针（技术设计 §3.4）：
 * - 所有请求由适配器定义生成，凭据只进请求头/签名，不进 URL、错误消息或日志；
 * - HTTP 失败按交易所错误码 + 状态码映射为闭集失败原因；
 * - 5 项只读检查逐项独立出状态与时刻；凭证探测成功后鉴权类拒绝按「缺权限」归类。
 */
import type { ExchangeDefinition, ReadOnlyEndpoint } from '../contracts/exchangeDefinition'
import type { ConnectionFailureCode, PermissionItemStatus } from '../contracts/states'

export type EndpointCallResult =
  | Readonly<{ ok: true; raw: unknown; status: number }>
  | Readonly<{ ok: false; failure: ConnectionFailureCode; permissionDenied: boolean; exchangeCode: string | null; status: number | null }>

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

function classifyFailure(input: Readonly<{
  definition: ExchangeDefinition
  status: number
  exchangeCode: string | null
  afterCredentialProbe: boolean
}>): Readonly<{ failure: ConnectionFailureCode; permissionDenied: boolean }> {
  const { definition, status, exchangeCode, afterCredentialProbe } = input
  const mapped = exchangeCode === null ? undefined : definition.errorMapping.codes[exchangeCode]
  if (mapped !== undefined) return { failure: mapped, permissionDenied: mapped === 'permission-insufficient' }
  if (
    afterCredentialProbe
    && exchangeCode !== null
    && definition.errorMapping.permissionCodes.includes(exchangeCode)
  ) {
    return { failure: 'permission-insufficient', permissionDenied: true }
  }
  if (status === 429 || status === 418) return { failure: 'rate-limited', permissionDenied: false }
  if (status >= 500) return { failure: 'exchange-unavailable', permissionDenied: false }
  if (status === 401 || status === 403) {
    return afterCredentialProbe
      ? { failure: 'permission-insufficient', permissionDenied: true }
      : { failure: 'invalid-credentials', permissionDenied: false }
  }
  return { failure: 'unknown', permissionDenied: false }
}

export async function callReadEndpoint(input: Readonly<{
  definition: ExchangeDefinition
  endpoint: ReadOnlyEndpoint
  credentials: Readonly<Record<string, string>>
  nowMs: number
  fetchImpl: typeof fetch
  afterCredentialProbe?: boolean
  /** 成交/收入同步按标的请求时传入；缺省退回定义表的探针标的。 */
  nativeInstrumentId?: string
  /** 动态查询参数（时间窗口/分页）；只由同步服务从定义生成。 */
  query?: Readonly<Record<string, string>>
}>): Promise<EndpointCallResult> {
  let request
  try {
    const nativeInstrumentId = input.nativeInstrumentId
      ?? (input.endpoint.needsInstrument === true ? input.definition.probeInstrumentId : undefined)
    request = input.definition.buildRequest(input.endpoint, {
      credentials: input.credentials,
      nowMs: input.nowMs,
      ...(nativeInstrumentId === undefined ? {} : { nativeInstrumentId }),
      ...(input.query === undefined ? {} : { query: input.query })
    })
  } catch {
    return Object.freeze({
      ok: false, failure: 'invalid-credentials' as const, permissionDenied: false, exchangeCode: null, status: null
    })
  }
  let response: Response
  try {
    response = await input.fetchImpl(request.url, { method: request.method, headers: request.headers })
  } catch {
    return Object.freeze({
      ok: false, failure: 'network-error' as const, permissionDenied: false, exchangeCode: null, status: null
    })
  }
  let text = ''
  try {
    text = await response.text()
  } catch {
    text = ''
  }
  const raw = safeJson(text)
  const exchangeCode = input.definition.errorCodeOf(raw)
  if (response.ok && exchangeCode === null) {
    return Object.freeze({ ok: true, raw, status: response.status })
  }
  const classified = classifyFailure({
    definition: input.definition,
    status: response.status,
    exchangeCode,
    afterCredentialProbe: input.afterCredentialProbe === true
  })
  return Object.freeze({
    ok: false,
    failure: classified.failure,
    permissionDenied: classified.permissionDenied,
    exchangeCode,
    status: response.status
  })
}

export type PermissionCheckResult = Readonly<{
  id: ExchangeDefinition['permissionChecks'][number]['id']
  status: PermissionItemStatus
  checkedAt: string
}>

/** 顺序调用一组只读端点（刷新/重同步触发用）；返回第一个失败原因或 null。 */
export async function runReadOnlyEndpoints(input: Readonly<{
  definition: ExchangeDefinition
  endpoints: readonly ReadOnlyEndpoint[]
  credentials: Readonly<Record<string, string>>
  nowMs: number
  fetchImpl: typeof fetch
}>): Promise<ConnectionFailureCode | null> {
  for (const endpoint of input.endpoints) {
    const result = await callReadEndpoint({
      definition: input.definition,
      endpoint,
      credentials: input.credentials,
      nowMs: input.nowMs,
      fetchImpl: input.fetchImpl,
      afterCredentialProbe: true
    })
    if (!result.ok) return result.failure
  }
  return null
}

export type ConnectionProbeResult = Readonly<{
  passed: boolean
  failureCode: ConnectionFailureCode | null
  permissions: readonly PermissionCheckResult[]
  writeFlags: readonly string[]
  checkedAt: string
}>

/** 一次完整连接测试：权限探测 + 5 项只读检查；不写任何账户状态。 */
export async function probeExchangeConnection(input: Readonly<{
  definition: ExchangeDefinition
  credentials: Readonly<Record<string, string>>
  fetchImpl: typeof fetch
  nowMs: number
  checkedAt: string
}>): Promise<ConnectionProbeResult> {
  const { definition } = input
  const probe = await callReadEndpoint({
    definition,
    endpoint: definition.permissionProbe.endpoint,
    credentials: input.credentials,
    nowMs: input.nowMs,
    fetchImpl: input.fetchImpl
  })
  if (!probe.ok) {
    return Object.freeze({
      passed: false,
      failureCode: probe.failure,
      writeFlags: Object.freeze([]),
      checkedAt: input.checkedAt,
      permissions: Object.freeze(definition.permissionChecks.map((check) => Object.freeze({
        id: check.id,
        status: 'check-failed' as const,
        checkedAt: input.checkedAt
      })))
    })
  }
  const writeFlags = definition.permissionProbe.interpret(probe.raw).writeFlags
  const permissions: PermissionCheckResult[] = []
  let anyMissingPermission = false
  let firstFailure: ConnectionFailureCode | null = null
  for (const check of definition.permissionChecks) {
    let status: PermissionItemStatus = 'available'
    for (const endpoint of check.endpoints) {
      const result = await callReadEndpoint({
        definition,
        endpoint,
        credentials: input.credentials,
        nowMs: input.nowMs,
        fetchImpl: input.fetchImpl,
        afterCredentialProbe: true
      })
      if (result.ok) continue
      if (result.permissionDenied || result.failure === 'permission-insufficient') {
        status = 'missing-permission'
        anyMissingPermission = true
      } else {
        status = 'check-failed'
        if (firstFailure === null) firstFailure = result.failure
      }
      break
    }
    permissions.push(Object.freeze({ id: check.id, status, checkedAt: input.checkedAt }))
  }
  const passed = permissions.every((item) => item.status === 'available')
  const failureCode = passed
    ? null
    : anyMissingPermission
      ? 'permission-insufficient' as const
      : firstFailure ?? 'unknown' as const
  return Object.freeze({
    passed,
    failureCode,
    permissions: Object.freeze(permissions),
    writeFlags: Object.freeze([...writeFlags]),
    checkedAt: input.checkedAt
  })
}
