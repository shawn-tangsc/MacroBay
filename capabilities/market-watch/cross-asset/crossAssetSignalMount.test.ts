import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { wireCrossAssetFromRuntimePorts } from './crossAssetWiring'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'

/**
 * Electron 的 `net` 在单测里不存在。索引运行时构造传输层时会取它一次（即使这一次不联网）。
 *  只替换这一处，其余照旧——这条用例验装配，不验网络。
 */
vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

/**
 * 装配层的挂载必须有一处被断言的调用。
 *
 * 漏挂不会有任何报错：市场状态那条腿只是永远不产信号，看起来和市场很安静一模一样。这里走
 * **真的**统一入口，只把外部世界收成假点（作业运行时、网络），断言 producer 确实挂上了、
 * 而且挂上去的那条腿能真的被问一次。
 */
describe('market-watch unified cross-asset mounting', () => {
  it('mounts the market-state producers, and the mounted legs answer', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mi-wire-cross-asset-'))
    try {
      const wire = wireCrossAssetFromRuntimePorts(unifiedRuntimePorts({
        dataDir,
        asOf: '2026-11-28T03:15:00.000Z',
        ipcRegister: vi.fn() as never
      }))

      expect(wire.crossAssetStore).toBeDefined()
      expect(wire.signalProducers).toHaveLength(3)

      const asOf = '2026-11-28T03:15:00.000Z'
      // 急动：空库 → 五条腿都读不到，于是五条 `unavailable` —— 证明挂上去的是真读取口，不是空壳。
      const sharpMove = await wire.signalProducers[0]!.query({ asOf })
      expect(sharpMove.map(signal => signal.signal.ruleId)).toEqual([
        'sharp-move-nasdaq', 'sharp-move-btc', 'sharp-move-eth', 'sharp-move-dxy', 'sharp-move-gold'
      ])
      expect(sharpMove.every(signal => signal.signal.readiness === 'unavailable')).toBe(true)

      // 区间突破：空库 → 三个完整日一个都凑不齐 → 五条 `unavailable`。
      // 判据是「判不了」，不是「没破位」：后者会一个字都不产，这正是这条用例要分清的两种零。
      const rangeBreak = await wire.signalProducers[1]!.query({ asOf })
      expect(rangeBreak.map(signal => signal.signal.ruleId)).toEqual([
        'range-break-nasdaq', 'range-break-btc', 'range-break-eth', 'range-break-dxy', 'range-break-gold'
      ])
      expect(rangeBreak.every(signal => signal.signal.readiness === 'unavailable')).toBe(true)
      expect(rangeBreak.length).toBeGreaterThan(0)

      // 判读变化：空库的判读是 `undetermined`（读不到）——按口径「读不到不判」，**一条都不产**。
      const readingChange = await wire.signalProducers[2]!.query({ asOf })
      expect(readingChange).toHaveLength(0)
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('resolves installBriefBackfill from the briefing read port on the unified path', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mi-wire-cross-asset-briefing-'))
    try {
      const installBriefBackfill = vi.fn()
      const ports = unifiedRuntimePorts({ dataDir })
      const wire = wireCrossAssetFromRuntimePorts({
        ...ports,
        readPorts: {
          get: <T = unknown>(capabilityId: string): T | undefined => {
            if (capabilityId === 'briefing') return { installBriefBackfill } as T
            return ports.readPorts.get<T>(capabilityId)
          }
        }
      })

      expect(wire.crossAssetStore).toBeDefined()
      expect(installBriefBackfill).toHaveBeenCalledTimes(1)
      expect(installBriefBackfill.mock.calls[0]?.[0]).toBe(wire.crossAssetStore)
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('fails closed when the data-sources read port is missing on the unified path', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mi-wire-cross-asset-no-ds-'))
    try {
      const ports = unifiedRuntimePorts({ dataDir })
      expect(() => wireCrossAssetFromRuntimePorts({
        ...ports,
        readPorts: { get: () => undefined }
      } as never)).toThrow('market-watch:data-sources-read-port-missing')
    } finally {
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
