import { afterEach, describe, expect, it, vi } from 'vitest'

import { loadMarketAnalysisRunOutcome } from './marketAnalysisRunOutcome'

const at = '2026-11-11T07:03:10.189Z'

afterEach(() => vi.unstubAllGlobals())

const run = {
  id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'invalid-output',
  failureCode: 'analysis-missing-evidence', queuedAt: at, startedAt: at, completedAt: at,
  asOf: at, dataCutoff: at, evidenceCount: 3
}

describe('loadMarketAnalysisRunOutcome', () => {
  it('reads one run by id and keeps only what the card shows', async () => {
    const invoke = vi.fn(async () => run)
    vi.stubGlobal('window', { platform: { products: { invoke } } })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-1')).resolves.toEqual({
      state: 'available',
      run: { id: 'mi-ar-1', status: 'invalid-output', failureCode: 'analysis-missing-evidence', queuedAt: at, startedAt: at, completedAt: at }
    })
    expect(invoke).toHaveBeenCalledWith('market-intelligence', 'marketAnalysis.getAnalysisRun', { id: 'mi-ar-1' })
  })

  it('still reads a run that carries the newer detail columns', async () => {
    // 同一个 IPC 陆续多了几列：触发依据、数据来源、复盘的首份时刻。这一路不读它们，
    // 但键集校验必须认得——否则一条正常的运行结果会因为「多了一个键」被判成读不到。
    vi.stubGlobal('window', {
      platform: {
        products: {
          invoke: vi.fn(async () => ({
            ...run,
            triggerEvidence: { ruleId: 'move', values: { observedPct: -0.92 } },
            dataSources: [{ sourceId: 'binance-spot', label: 'Binance 现货' }],
            initialRunCompletedAt: at
          }))
        }
      }
    })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-1')).resolves.toMatchObject({ state: 'available' })
  })

  it('separates "no record" from "could not read"', async () => {
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => { throw new Error('analysis-run-not-found') }) } } })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-x')).resolves.toEqual({ state: 'no-record' })

    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => { throw new Error('ipc down') }) } } })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-1')).resolves.toEqual({ state: 'unreadable' })
  })

  it('still reads a run that carries the trigger key the detail needs', async () => {
    // 同一个 IPC 上多了一列（详情用它显示「因为什么触发」）。这一路不读它，但键集校验必须认得——
    // 否则一条正常的运行结果会因为「多了一个键」被判成读不到，自动会话卡片整块变空白。
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => ({ ...run, triggerKey: 'schedule.asia.open' })) } } })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-1')).resolves.toEqual({
      state: 'available',
      run: { id: 'mi-ar-1', status: 'invalid-output', failureCode: 'analysis-missing-evidence', queuedAt: at, startedAt: at, completedAt: at }
    })
  })

  it('still reads a run that carries the module and the failure detail the detail screen needs', async () => {
    // 14498dcf1 给详情加了 `moduleId`，这一路没登记 → 正常运行被判成「读不到」，整张卡读取失败。
    // 2026-11-28 同形状发生过一次，这是第三次；键表收敛到一处，由守卫钉住。
    vi.stubGlobal('window', {
      platform: { products: { invoke: vi.fn(async () => ({ ...run, moduleId: 'market-state', failureDetailCode: 'shape:knownFacts' })) } }
    })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-1')).resolves.toEqual({
      state: 'available',
      run: { id: 'mi-ar-1', status: 'invalid-output', failureCode: 'analysis-missing-evidence', queuedAt: at, startedAt: at, completedAt: at }
    })
  })

  it('refuses a payload it cannot trust instead of rendering half a card', async () => {
    vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => ({ ...run, status: 'weird' })) } } })
    await expect(loadMarketAnalysisRunOutcome('mi-ar-1')).resolves.toEqual({ state: 'unreadable' })
  })
})
