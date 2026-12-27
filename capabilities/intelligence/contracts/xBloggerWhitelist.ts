/**
 * X 博主白名单配置契约（r58 / 架构 `10-x-blogger-whitelist-config-design.md`，2026-12-27）。
 *
 * 用户只填 X 用户名（handle）；数字账号 ID（restId）与显示名（label）由系统解析、保存后只读。
 * 持久化在 intelligence dataDir 的独立 JSON（`intelligence-x-bloggers-whitelist.json`）：
 * 文件不存在 = 用 entries.ts 的默认 8 条；文件存在但读/解析/形状/版本失败 = error，绝不回落默认。
 * 本文件只有类型、策略与纯函数（校验 / 读取解析 / 默认名单规范化），不碰文件与网络。
 */
export type XBloggerWhitelistAccount = Readonly<{
  /** 稳定身份：X 数字 rest_id；系统解析写入，保存后只读。 */
  restId: string
  /** X 用户名，不带前导 @；用户唯一可填字段。 */
  handle: string
  /** 显示名（沿用 entries 的 label 字段）；系统解析；可空，UI 缺省显示 @handle。 */
  label?: string
  /** 沿用现有 adapterConfig 的 tier；v1 全为 'kol'，不暴露。 */
  tier?: 'kol'
}>

export const xBloggerWhitelistPolicy = Object.freeze({
  schemaVersion: 1,
  fileName: 'intelligence-x-bloggers-whitelist.json',
  minAccounts: 1,
  maxAccounts: 20,
  handlePattern: /^[A-Za-z0-9_]{1,15}$/u,
  restIdPattern: /^\d{1,32}$/u,
  labelMaxLength: 80
})

export type XBloggerWhitelistReadFailureReason =
  | 'unreadable'
  | 'invalid-json'
  | 'invalid-shape'
  | 'unsupported-schema'

export type XBloggerWhitelistReadResult =
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'ok'; accounts: readonly XBloggerWhitelistAccount[]; updatedAt: string }>
  | Readonly<{ state: 'error'; reason: XBloggerWhitelistReadFailureReason; detail?: string }>

export type XBloggerWhitelistResolved =
  | Readonly<{ state: 'ok'; accounts: readonly XBloggerWhitelistAccount[]; isDefault: boolean; updatedAt?: string }>
  | Readonly<{ state: 'error'; reason: XBloggerWhitelistReadFailureReason }>

export type XBloggerWhitelistView = Readonly<{
  accounts: readonly XBloggerWhitelistAccount[]
  isDefault: boolean
  updatedAt?: string
  defaults: readonly XBloggerWhitelistAccount[]
}>

export type XBloggerAccountResolveResult =
  | Readonly<{ state: 'ok'; account: XBloggerWhitelistAccount }>
  | Readonly<{ state: 'not-found'; code?: string }>
  | Readonly<{ state: 'unavailable'; code?: string }>

export type XBloggerWhitelistSaveResult = Readonly<{
  accounts: readonly XBloggerWhitelistAccount[]
  updatedAt: string
}>

export type XBloggerWhitelistErrorCode =
  | 'invalid-shape'
  | 'invalid-handle'
  | 'duplicate-handle'
  | 'unresolved-account'
  | 'invalid-rest-id'
  | 'duplicate-rest-id'
  | 'invalid-label'
  | 'too-few'
  | 'too-many'
  | 'read-failed'
  | 'save-failed'
  | 'save-verify-failed'

export class XBloggerWhitelistError extends Error {
  readonly code: XBloggerWhitelistErrorCode
  constructor(code: XBloggerWhitelistErrorCode, detail?: string) {
    super(detail === undefined ? `x-blogger-whitelist-${code}` : `x-blogger-whitelist-${code}:${detail}`)
    this.name = 'XBloggerWhitelistError'
    this.code = code
  }
}

/** 用户输入 → 规范 handle（去前后空白、去一个前导 @、校验 X 用户名规则）；非法返回 undefined。 */
export function normalizeXBloggerHandle(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  let handle = value.trim()
  if (handle.startsWith('@')) handle = handle.slice(1).trim()
  if (!xBloggerWhitelistPolicy.handlePattern.test(handle)) return undefined
  return handle
}

function normalizeLabel(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new XBloggerWhitelistError('invalid-label')
  const label = value.trim()
  if (label.length === 0) return undefined
  if (label.length > xBloggerWhitelistPolicy.labelMaxLength) throw new XBloggerWhitelistError('invalid-label')
  return label
}

/**
 * 保存端整份校验与规范化：任何一项非法整份抛具名错误（不截断、不跳过、不猜）。
 * 顺序：数组/数量 → 每项形状 → restId/handle/label → 重复（handle 忽略大小写、restId）。
 */
export function normalizeXBloggerWhitelistAccounts(input: unknown): readonly XBloggerWhitelistAccount[] {
  if (!Array.isArray(input)) throw new XBloggerWhitelistError('invalid-shape')
  if (input.length < xBloggerWhitelistPolicy.minAccounts) throw new XBloggerWhitelistError('too-few')
  if (input.length > xBloggerWhitelistPolicy.maxAccounts) throw new XBloggerWhitelistError('too-many')
  const out: XBloggerWhitelistAccount[] = []
  const handles = new Set<string>()
  const restIds = new Set<string>()
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw new XBloggerWhitelistError('invalid-shape')
    const record = raw as Record<string, unknown>
    const restRaw = record.restId
    if (restRaw === undefined || restRaw === null || (typeof restRaw === 'string' && restRaw.trim().length === 0)) {
      throw new XBloggerWhitelistError('unresolved-account')
    }
    if (typeof restRaw !== 'string' || !xBloggerWhitelistPolicy.restIdPattern.test(restRaw.trim())) {
      throw new XBloggerWhitelistError('invalid-rest-id')
    }
    const restId = restRaw.trim()
    const handle = normalizeXBloggerHandle(record.handle)
    if (handle === undefined) throw new XBloggerWhitelistError('invalid-handle')
    const label = normalizeLabel(record.label)
    const handleKey = handle.toLowerCase()
    if (handles.has(handleKey)) throw new XBloggerWhitelistError('duplicate-handle')
    if (restIds.has(restId)) throw new XBloggerWhitelistError('duplicate-rest-id')
    handles.add(handleKey)
    restIds.add(restId)
    out.push(Object.freeze({
      restId,
      handle,
      ...(label === undefined ? {} : { label }),
      tier: 'kol' as const
    }))
  }
  return Object.freeze(out)
}

/**
 * entries.ts 默认账号 → 白名单默认（只用于「无文件/恢复默认」的 fallback）。
 * 默认来源可信，遇到不完整条目跳过而不是让整个默认名单失败。
 */
export function xBloggerWhitelistDefaultsFromConfig(accounts: unknown): readonly XBloggerWhitelistAccount[] {
  if (!Array.isArray(accounts)) return Object.freeze([])
  const out: XBloggerWhitelistAccount[] = []
  const handles = new Set<string>()
  const restIds = new Set<string>()
  for (const raw of accounts) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) continue
    const record = raw as Record<string, unknown>
    if (typeof record.restId !== 'string') continue
    const restId = record.restId.trim()
    if (!xBloggerWhitelistPolicy.restIdPattern.test(restId)) continue
    const handle = normalizeXBloggerHandle(record.handle)
    if (handle === undefined) continue
    const handleKey = handle.toLowerCase()
    if (handles.has(handleKey) || restIds.has(restId)) continue
    let label: string | undefined
    if (typeof record.label === 'string') {
      const trimmed = record.label.trim()
      if (trimmed.length > 0 && trimmed.length <= xBloggerWhitelistPolicy.labelMaxLength) label = trimmed
    }
    handles.add(handleKey)
    restIds.add(restId)
    out.push(Object.freeze({
      restId,
      handle,
      ...(label === undefined ? {} : { label }),
      tier: 'kol' as const
    }))
  }
  return Object.freeze(out)
}

/**
 * 读结果 + 默认名单 → 有效名单（唯一口径）：
 * missing → 默认（isDefault=true）；ok → 文件（不重种默认）；error → error（不回落默认）。
 */
export function resolveXBloggerWhitelist(input: Readonly<{
  read: XBloggerWhitelistReadResult
  defaults: readonly XBloggerWhitelistAccount[]
}>): XBloggerWhitelistResolved {
  if (input.read.state === 'missing') {
    return Object.freeze({ state: 'ok', accounts: input.defaults, isDefault: true })
  }
  if (input.read.state === 'error') {
    return Object.freeze({ state: 'error', reason: input.read.reason })
  }
  if (input.read.accounts.length < xBloggerWhitelistPolicy.minAccounts
    || input.read.accounts.length > xBloggerWhitelistPolicy.maxAccounts) {
    return Object.freeze({ state: 'error', reason: 'invalid-shape' })
  }
  return Object.freeze({
    state: 'ok',
    accounts: input.read.accounts,
    isDefault: false,
    updatedAt: input.read.updatedAt
  })
}

/** IPC 服务端口（self runtime 构造，registerIntelligenceIpc 消费）。 */
export type XBloggerWhitelistIpcPort = Readonly<{
  readResult: () => XBloggerWhitelistReadResult
  defaults: () => readonly XBloggerWhitelistAccount[]
  resolve: (handle: string) => Promise<XBloggerAccountResolveResult>
  save: (accounts: readonly unknown[]) => XBloggerWhitelistSaveResult
}>
