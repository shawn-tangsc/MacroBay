import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it, vi } from 'vitest'

import { wireCrossAsset } from './crossAsset'

/**
 *  Electron 的 `net` 在单测里不存在。索引运行时构造传输层时会取它一次（即使这一次不联网）。
 *  只替换这一处，其余照旧——这条用例验装配，不验网络。
 */
vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

/**
 * 装配层的挂载必须有一处被断言的调用。
 *
 * 漏挂不会有任何报错：市场状态那条腿只是永远不产信号，看起来和市场很安静一模一样。所以这里走
 * **真的** `wireCrossAsset`，只把它的外部世界收成几个假点（IPC 注册、作业运行时、网络），
 * 断言 producer 确实挂上了、而且挂上去的那条腿能真的被问一次。
 */
function fakeWireInput() {
  const producers: { query: (input: { asOf: string }) => Promise<readonly { signal: { ruleId: string; readiness: string } }[]> }[] = []
  const addModuleSignalProducer = vi.fn((producer: (typeof producers)[number]) => { producers.push(producer) })
  const setCrossAssetQuery = vi.fn()
  return {
    producers,
    addModuleSignalProducer,
    setCrossAssetQuery,
    input: {
      register: vi.fn() as never,
      deps: {
        // 这一笔只需要注册不炸；作业真正跑不跑不在本条用例的判据里。Proxy 兜住所有注册类方法，
        // 只把两个「读」的固定成数组形状。
        jobRuntime: new Proxy(
          { listSchedules: () => [], listRuns: () => [] },
          { get: (target, key) => (target as Record<string, unknown>)[key as string] ?? vi.fn(async () => undefined) }
        ) as never,
        platformFetch: async () => { throw new Error('offline-in-test') }
      },
      intelligenceModule: {
        crossAssetProfiles: { getProfile: () => undefined, resolveProfile: async () => undefined },
        requestGovernanceQueue: { enqueue: vi.fn() } as never,
        sourceCredentials: { getByRef: async () => undefined },
        macroMarket: { store: { series: () => [] } },
        publicQueryService: { addModuleSignalProducer, setCrossAssetQuery },
        marketAnalysisRuntime: { setCrossAssetQuery: vi.fn() },
        newsSentiment: { store: undefined },
        rawRecordStore: {}
      } as never
    }
  }
}

it('mounts the market-state sharp-move producer, and the mounted leg answers', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mi-wire-cross-asset-'))
  try {
    const { producers, addModuleSignalProducer, setCrossAssetQuery, input } = fakeWireInput()
    const wire = wireCrossAsset({ ...input, productDataDir: dataDir } as never)

    expect(wire.crossAssetStore).toBeDefined()
    // 就是这一条：装配点漏了它，整个市场状态永远不产信号，而任何地方都不会报错。
    expect(addModuleSignalProducer).toHaveBeenCalledTimes(1)
    expect(setCrossAssetQuery).toHaveBeenCalled()
    expect(producers).toHaveLength(1)

    // 空库：五条腿都读不到，于是五条 `unavailable` —— 证明挂上去的是真读取口，不是空壳。
    const signals = await producers[0]!.query({ asOf: '2026-11-28T03:15:00.000Z' })
    expect(signals.map(signal => signal.signal.ruleId)).toEqual([
      'sharp-move-nasdaq', 'sharp-move-btc', 'sharp-move-eth', 'sharp-move-dxy', 'sharp-move-gold'
    ])
    expect(signals.every(signal => signal.signal.readiness === 'unavailable')).toBe(true)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
})
