import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProductToolGuardError, type ToolCallContext } from '@platform/ai/product-tools/capabilityTypes'
import { setMarketAnalysisContextToolReader } from './marketAnalysisContextTool'
import { setCrossAssetSnapshotToolPort } from './crossAssetSnapshotTool'
import {
  handleConfigureCrossAssetInterfaceTool,
  handleGetCrossAssetSnapshotTool,
  handleGetMarketAnalysisContextTool,
  setConfigureCrossAssetWriteToolDeps
} from './marketWatchToolHandlers'
import { configureCrossAssetInterfaceTool } from './crossAssetWriteTool'

const context = (): ToolCallContext => ({
  toolCallId: 'call-1', productId: 'market-intelligence', toolName: 'configure_cross_asset_interface', schemaVersion: 1,
  agentId: 'agent-1', agentSessionId: 'session-1', signal: new AbortController().signal, log: async () => undefined
})

afterEach(() => {
  setMarketAnalysisContextToolReader(undefined)
  setCrossAssetSnapshotToolPort(undefined)
  setConfigureCrossAssetWriteToolDeps(undefined)
})

describe('market-watch 平台签名工具 handler', () => {
  it('get_market_analysis_context 走输入守卫与输出脱敏', async () => {
    setMarketAnalysisContextToolReader(async () => ({
      state: 'available',
      facts: [{ factId: 'f1', sourceUrl: 'https://example.invalid/a' }],
      evidenceRefs: [{ evidenceRefId: 'e1', sourceUrl: 'https://example.invalid/a' }]
    }))
    await expect(handleGetMarketAnalysisContextTool({ eventGroupId: 'g1', asOf: '2026-12-20T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'available', facts: [{ factId: 'f1' }], evidenceRefs: [{ evidenceRefId: 'e1' }] })
    await expect(handleGetMarketAnalysisContextTool({ eventGroupId: 'g1' })).rejects.toMatchObject({ code: 'missing-property' })
    await expect(handleGetMarketAnalysisContextTool({ surprise: true })).rejects.toMatchObject({ code: 'unexpected-property' })
    await expect(handleGetMarketAnalysisContextTool({ eventGroupId: 'group-1', asOf: 1 }))
      .rejects.toMatchObject({ code: 'type-mismatch' })
  })

  it('get_cross_asset_snapshot 经绑定读口返回快照，并拒绝多余字段', async () => {
    setCrossAssetSnapshotToolPort({
      queryCrossAssetSnapshot: async () => ({ mode: 'historical' }),
      readConfiguration: async () => ({ state: 'configured', enabled: true }),
      readLeaseState: async () => 'active'
    })
    await expect(handleGetCrossAssetSnapshotTool({ range: '24h' })).resolves.toMatchObject({
      state: 'available', interface: { state: 'configured', enabled: true, lease: 'active' }
    })
    await expect(handleGetCrossAssetSnapshotTool({ range: '24h', extra: true })).rejects.toMatchObject({ code: 'unexpected-property' })
  })

  it('configure_cross_asset_interface 未绑定写端口时 fail-closed，绑定后按动作规则校验并执行', async () => {
    expect(configureCrossAssetInterfaceTool).toMatchObject({ readOnly: false, requiresApproval: 'always' })
    await expect(handleConfigureCrossAssetInterfaceTool({ action: 'acquire' }, context()))
      .rejects.toBeInstanceOf(ProductToolGuardError)

    const operations = {
      acquire: vi.fn(async () => ({ state: 'active', leaseId: 'lease-1', expiresAt: 1000 })),
      renew: vi.fn(async () => ({ state: 'active', leaseId: 'lease-1', expiresAt: 2000 })),
      release: vi.fn(async () => ({ state: 'released' })),
      refresh: vi.fn(async () => ({ state: 'accepted' })),
      testInterface: vi.fn(async () => ({ state: 'busy' })),
      cancelInterfaceTest: vi.fn(async () => ({ state: 'cancelled' }))
    }
    const append = vi.fn()
    setConfigureCrossAssetWriteToolDeps({
      crossAssetOps: {
        ...operations,
        readConfiguration: async () => ({ state: 'configured' as const, enabled: true })
      },
      openChangeLog: () => ({ append })
    })
    await expect(handleConfigureCrossAssetInterfaceTool({ action: 'acquire' }, context())).resolves.toMatchObject({
      state: 'active', leaseId: 'lease-1'
    })
    expect(operations.acquire).toHaveBeenCalledTimes(1)
    expect(append).toHaveBeenCalledTimes(1)
    await expect(handleConfigureCrossAssetInterfaceTool({ action: 'renew' }, context()))
      .rejects.toMatchObject({ code: 'missing-property' })
    await expect(handleConfigureCrossAssetInterfaceTool({ action: 'acquire', leaseId: 'forbidden' }, context()))
      .rejects.toMatchObject({ code: 'invalid-action-fields' })
  })
})
