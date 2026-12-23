/**
 * 交易所目录纯函数（技术设计 §3.1）：按分类取条目、写命令的交易所闸门、目录自检。
 *
 * 通用代码不出现交易所名；交易所名只在 `sources/exchanges/catalog.ts` 的数据注册表里。
 * `pending` 条目没有任何可配置面：写命令的唯一闸门 `resolveWriteTarget` 一律返回
 * `exchange-not-implemented`，同步/任务循环只遍历 `implementedExchanges`。
 */
import type {
  ExchangeCatalogEntry,
  ExchangeCatalogViewEntry,
  ImplementedExchangeCatalogEntry,
  PendingExchangeCatalogEntry,
  WriteTargetResolution
} from '../contracts/exchangeCatalog'
import {
  EXCHANGE_PERMISSION_CHECK_IDS,
  READ_ONLY_ENDPOINT_KINDS,
  type ExchangeDefinition,
  type ReadOnlyEndpoint
} from '../contracts/exchangeDefinition'

/** 待接入条目绝不能带的字段（定义、凭据、能力集、探针、端点）。 */
export const PENDING_FORBIDDEN_KEYS = [
  'definition', 'credentialFields', 'capabilities', 'permissionProbe',
  'permissionChecks', 'sync', 'rateLimit', 'endpoints', 'instrumentMetadata', 'errorMapping'
] as const

function byOrder(left: ExchangeCatalogEntry, right: ExchangeCatalogEntry): number {
  return left.order - right.order || left.exchangeId.localeCompare(right.exchangeId)
}

export function implementedExchanges(
  catalog: readonly ExchangeCatalogEntry[]
): readonly ImplementedExchangeCatalogEntry[] {
  return catalog.filter((entry): entry is ImplementedExchangeCatalogEntry => entry.listCategory === 'implemented')
    .sort(byOrder)
}

export function pendingExchanges(
  catalog: readonly ExchangeCatalogEntry[]
): readonly PendingExchangeCatalogEntry[] {
  return catalog.filter((entry): entry is PendingExchangeCatalogEntry => entry.listCategory === 'pending')
    .sort(byOrder)
}

/** 写命令（保存、写凭据、测试、启用、切换策略、同步）的唯一交易所闸门。 */
export function resolveWriteTarget(
  catalog: readonly ExchangeCatalogEntry[],
  exchangeId: string
): WriteTargetResolution {
  const entry = catalog.find((candidate) => candidate.exchangeId === exchangeId)
  if (entry === undefined || entry.listCategory !== 'implemented') {
    return Object.freeze({ ok: false, errorCode: 'exchange-not-implemented' } as const)
  }
  return Object.freeze({ ok: true, entry } as const)
}

/** 一个定义里引用到的全部只读端点（探针、5 项检查、标的元数据、同步/流）。 */
export function definitionEndpoints(definition: ExchangeDefinition): readonly ReadOnlyEndpoint[] {
  return [
    definition.permissionProbe.endpoint,
    ...definition.permissionChecks.flatMap((check) => [...check.endpoints]),
    definition.instrumentMetadata.endpoints.spot,
    definition.instrumentMetadata.endpoints.derivative,
    ...definition.snapshot.map((source) => source.endpoint),
    ...definition.snapshot.flatMap((source) => [...(source.companions ?? [])]),
    ...definition.sync.endpoints.fills,
    ...definition.sync.endpoints.income,
    ...(definition.sync.endpoints.orders ?? []),
    ...(definition.sync.stream?.endpoints ?? [])
  ]
}

/** 只读端点守卫（§8.1）：端点只能来自读类闭集；只有 session-key 允许 POST/PUT（listenKey 会话管理）。 */
export function exchangeEndpointViolations(endpoint: ReadOnlyEndpoint): readonly string[] {
  const violations: string[] = []
  if (!(READ_ONLY_ENDPOINT_KINDS as readonly string[]).includes(endpoint.kind)) {
    violations.push(`端点 ${endpoint.id} 使用非只读类型 ${String(endpoint.kind)}`)
  }
  const isSessionKey = endpoint.kind === 'session-key'
  if (endpoint.method !== 'GET' && !(isSessionKey && (endpoint.method === 'POST' || endpoint.method === 'PUT'))) {
    violations.push(`端点 ${endpoint.id} 不是只读方法：${endpoint.method}`)
  }
  if (!endpoint.origin.startsWith('https://')) violations.push(`端点 ${endpoint.id} 源站不是 https`)
  if (!endpoint.path.startsWith('/')) violations.push(`端点 ${endpoint.id} 路径必须以 / 开头`)
  if (endpoint.access !== undefined && endpoint.access !== 'public' && endpoint.access !== 'private') {
    violations.push(`端点 ${endpoint.id} access 不合法：${String(endpoint.access)}`)
  }
  if (endpoint.kind === 'instruments' && endpoint.access !== 'public') {
    violations.push(`标的元数据端点 ${endpoint.id} 必须标 access: public`)
  }
  if (endpoint.kind !== 'instruments' && endpoint.access === 'public') {
    violations.push(`仅标的元数据端点可公开，${endpoint.id}（${endpoint.kind}）不得标 public`)
  }
  return violations
}

/** 完整 ExchangeDefinition 守卫：只读端点、凭据字段、5 项权限检查、标的元数据齐全。 */
export function exchangeDefinitionViolations(definition: ExchangeDefinition): readonly string[] {
  const violations: string[] = []
  for (const endpoint of definitionEndpoints(definition)) {
    violations.push(...exchangeEndpointViolations(endpoint))
  }
  if (definition.credentialFields.length === 0) violations.push(`交易所 ${definition.exchangeId} 缺少凭据字段定义`)
  const fieldIds = new Set<string>()
  for (const field of definition.credentialFields) {
    if (fieldIds.has(field.id)) violations.push(`交易所 ${definition.exchangeId} 凭据字段重复：${field.id}`)
    fieldIds.add(field.id)
  }
  const checkIds = definition.permissionChecks.map((check) => check.id)
  if (new Set(checkIds).size !== checkIds.length) violations.push(`交易所 ${definition.exchangeId} 权限检查项重复`)
  for (const required of EXCHANGE_PERMISSION_CHECK_IDS) {
    if (!checkIds.includes(required)) violations.push(`交易所 ${definition.exchangeId} 缺少权限检查项：${required}`)
  }
  for (const check of definition.permissionChecks) {
    if (check.endpoints.length === 0) violations.push(`交易所 ${definition.exchangeId} 检查项 ${check.id} 没有端点`)
  }
  if (typeof definition.permissionProbe.interpret !== 'function') {
    violations.push(`交易所 ${definition.exchangeId} 缺少权限探测解析器`)
  }
  if (typeof definition.instrumentMetadata.parser !== 'function') {
    violations.push(`交易所 ${definition.exchangeId} 缺少标的元数据解析器`)
  }
  if (!Array.isArray(definition.snapshot) || definition.snapshot.length === 0) {
    violations.push(`交易所 ${definition.exchangeId} 缺少账户快照来源`)
  } else {
    for (const source of definition.snapshot) {
      if (typeof source.parse !== 'function') {
        violations.push(`交易所 ${definition.exchangeId} 快照来源 ${source.accountScope} 缺少解析器`)
      }
      if (source.accountScope.trim() === '') {
        violations.push(`交易所 ${definition.exchangeId} 快照来源缺少账户范围`)
      }
    }
  }
  if (typeof definition.buildRequest !== 'function') {
    violations.push(`交易所 ${definition.exchangeId} 缺少 buildRequest`)
  }
  if (typeof definition.errorCodeOf !== 'function') {
    violations.push(`交易所 ${definition.exchangeId} 缺少 errorCodeOf`)
  }
  if (
    definition.tradeData === undefined
    || typeof definition.tradeData.parseFills !== 'function'
    || typeof definition.tradeData.parseIncome !== 'function'
    || typeof definition.tradeData.parseOrders !== 'function'
  ) {
    violations.push(`交易所 ${definition.exchangeId} 缺少成交/收入/订单解析器`)
  }
  const errorMapping = definition.errorMapping as unknown
  if (
    typeof errorMapping !== 'object' || errorMapping === null
    || typeof (errorMapping as { codes?: unknown }).codes !== 'object'
    || (errorMapping as { codes?: unknown }).codes === null
    || Array.isArray((errorMapping as { codes?: unknown }).codes)
    || !Array.isArray((errorMapping as { permissionCodes?: unknown }).permissionCodes)
  ) {
    violations.push(`交易所 ${definition.exchangeId} 的 errorMapping 形状不合法`)
  }
  if (definition.probeInstrumentId.trim() === '') {
    violations.push(`交易所 ${definition.exchangeId} 缺少探针标的`)
  }
  return violations
}

/** 目录自检：重复 id、空展示名、非有限/重复顺序、待接入条目带可配置面、已接入缺完整定义都报出来。 */
export function exchangeCatalogViolations(catalog: readonly ExchangeCatalogEntry[]): readonly string[] {
  const violations: string[] = []
  const seenIds = new Set<string>()
  const seenOrders = new Set<number>()
  for (const entry of catalog) {
    if (seenIds.has(entry.exchangeId)) violations.push(`交易所目录重复 id：${entry.exchangeId}`)
    seenIds.add(entry.exchangeId)
    if (entry.displayName['zh-CN'].trim() === '' || entry.displayName['en-US'].trim() === '') {
      violations.push(`交易所 ${entry.exchangeId} 展示名不完整`)
    }
    if (!Number.isFinite(entry.order)) violations.push(`交易所 ${entry.exchangeId} order 非有限数`)
    else if (seenOrders.has(entry.order)) violations.push(`交易所目录重复 order：${entry.order}`)
    else seenOrders.add(entry.order)
    if (entry.listCategory === 'pending') {
      for (const key of PENDING_FORBIDDEN_KEYS) {
        if (Object.prototype.hasOwnProperty.call(entry, key)) {
          violations.push(`待接入交易所 ${entry.exchangeId} 携带可配置面字段 ${key}`)
        }
      }
    } else {
      const definition = (entry as { definition?: unknown }).definition
      if (definition === undefined || definition === null) {
        violations.push(`已接入交易所 ${entry.exchangeId} 缺少完整 ExchangeDefinition`)
      } else if (typeof definition === 'object') {
        const typed = definition as ExchangeDefinition
        if (typed.exchangeId !== entry.exchangeId) {
          violations.push(`交易所 ${entry.exchangeId} 的 definition.exchangeId 不一致`)
        }
        violations.push(...exchangeDefinitionViolations(typed))
      }
    }
  }
  return violations
}

/** 渲染层可序列化目录视图：已接入去掉函数与端点，待接入只有展示元数据。 */
export function toExchangeCatalogView(
  catalog: readonly ExchangeCatalogEntry[]
): readonly ExchangeCatalogViewEntry[] {
  return catalog.map((entry) => {
    if (entry.listCategory === 'pending') {
      return Object.freeze({
        exchangeId: entry.exchangeId,
        displayName: entry.displayName,
        listCategory: 'pending' as const,
        order: entry.order
      })
    }
    const { definition } = entry
    return Object.freeze({
      exchangeId: entry.exchangeId,
      displayName: entry.displayName,
      listCategory: 'implemented' as const,
      order: entry.order,
      credentialFields: definition.credentialFields,
      accountScopes: definition.accountScopes,
      capabilities: definition.capabilities,
      permissionChecks: definition.permissionChecks.map((check) => Object.freeze({ id: check.id, title: check.title })),
      sync: Object.freeze({
        realtime: definition.sync.realtime,
        backfillWindowDays: definition.sync.backfillWindowDays,
        ...(definition.sync.pollIntervalMs === undefined ? {} : { pollIntervalMs: definition.sync.pollIntervalMs })
      })
    })
  })
}
