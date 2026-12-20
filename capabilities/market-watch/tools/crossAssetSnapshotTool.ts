import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'
import { canonicalAsOfOf } from '@platform/ai/product-tools/readAsOfTool'

import { readCrossAssetFailure } from '../public-query/crossAssetFailureReason'

const caveatsSchema = { type: 'array', items: { type: 'string' } } as const

const crossAssetSnapshotInputSchema = {
  type: 'object',
  required: ['range'],
  additionalProperties: false,
  properties: {
    range: { type: 'string', enum: ['1h', '24h', '7d'] },
    asOf: { type: 'string', format: 'date-time' }
  }
} as const

const crossAssetSnapshotOutputSchema = {
  type: 'object',
  required: ['state', 'interface'],
  properties: {
    state: { type: 'string', enum: ['available', 'unavailable'] },
    snapshot: { type: 'object' },
    interface: {
      type: 'object',
      required: ['state', 'enabled', 'lease'],
      properties: {
        state: { type: 'string', enum: ['configured', 'default', 'unknown'] },
        enabled: { type: ['boolean', 'null'] },
        lease: { type: 'string', enum: ['none', 'active', 'expired', 'unknown'] }
      }
    },
    caveats: caveatsSchema
  }
} as const

export const crossAssetSnapshotTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取跨资产观察快照：给定 range（1h/24h/7d）的收益曲线、已收盘窗口收益、相关性、相对收益与读数口径，并同时返回 interface（配置 state、enabled 与租约 lease）。interface 不表示数据好坏，只表示通道状态：state=unknown 或 lease=unknown 是「判定不了」，不是「确定没有」；lease=none 才是确定没有租约，expired 表示租约曾存在但已过期。限制：asOf 可省略，省略时取现在；没有可用快照时 state=unavailable，但仍带 interface，不编造读数；不返回 leaseId、端点、URL 或接口凭据。',
  title: { 'zh-CN': '跨资产快照', 'en-US': 'Cross-asset snapshot' },
  inputSchema: crossAssetSnapshotInputSchema,
  outputSchema: crossAssetSnapshotOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: true,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-cross-asset-snapshot'
})

export type CrossAssetSnapshotToolPort = Readonly<{
  queryCrossAssetSnapshot: (input: Readonly<{ range: '1h' | '24h' | '7d'; asOf: string; knowledgeAt: string }>) => Promise<unknown | undefined>
  readConfiguration: () => Promise<Readonly<{ state: 'configured' | 'default' | 'unknown'; enabled: boolean | null }>>
  readLeaseState: () => Promise<'none' | 'active' | 'expired' | 'unknown'>
  readFailure?: () => string | null | undefined
}>

let boundPort: CrossAssetSnapshotToolPort | undefined

/** 产品装配注入跨资产读口；未配置时工具返回 unavailable，不静默成空快照。 */
export function setCrossAssetSnapshotToolPort(port: CrossAssetSnapshotToolPort | undefined): void {
  boundPort = port
}

type CrossAssetInterfaceStatus = Readonly<{
  state: 'configured' | 'default' | 'unknown'
  enabled: boolean | null
  lease: 'none' | 'active' | 'expired' | 'unknown'
}>

async function readCrossAssetInterface(port: CrossAssetSnapshotToolPort): Promise<CrossAssetInterfaceStatus> {
  let state: CrossAssetInterfaceStatus['state'] = 'unknown'
  let enabled: boolean | null = null
  try {
    const configuration = await port.readConfiguration()
    if (configuration.state !== 'unknown') {
      state = configuration.state
      enabled = configuration.enabled
    }
  } catch {
    // Unknown stays unknown: the reader must not be told the channel is closed.
  }
  let lease: CrossAssetInterfaceStatus['lease'] = 'unknown'
  try {
    lease = await port.readLeaseState()
  } catch {
    // Same rule: an unreadable lease is not "no lease".
  }
  return Object.freeze({ state, enabled, lease })
}

export async function handleGetCrossAssetSnapshot(input: unknown): Promise<unknown> {
  const { range } = (input ?? {}) as { range: '1h' | '24h' | '7d' }
  const port = boundPort
  if (port === undefined) {
    return {
      state: 'unavailable',
      window: range,
      reason: 'not-wired',
      interface: { state: 'unknown', enabled: null, lease: 'unknown' },
      caveats: ['cross-asset-snapshot-unavailable']
    }
  }
  const interfaceStatus = await readCrossAssetInterface(port)
  const rawAsOf = (input as { asOf?: unknown } | null)?.asOf
  const askedAsOf = rawAsOf === undefined ? new Date().toISOString() : canonicalAsOfOf(input)
  if (askedAsOf === undefined) throw new Error('cross-asset-invalid-as-of')
  const snapshot = await port.queryCrossAssetSnapshot({ range, asOf: askedAsOf, knowledgeAt: askedAsOf })
  if (!snapshot) {
    return {
      state: 'unavailable',
      window: range,
      reason: (port.readFailure?.() ?? readCrossAssetFailure()) ?? 'unknown',
      interface: interfaceStatus,
      caveats: ['cross-asset-snapshot-unavailable']
    }
  }
  return { state: 'available', window: range, snapshot, interface: interfaceStatus, caveats: [] }
}
