// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TestFundsLedgerUiProvider } from './__fixtures__/testFundsLedgerChrome'
const defaultSignalClient: { query: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead> } = {
  query: async () => ({ state: 'unavailable', failureCode: 'query-failed' })
}

import type { ModuleSignalAnalysisRead } from '@platform/ai/analysis-run/store/signalAnalysisRead'
import { queryReadDeadlineMs } from '@platform/ui/async/queryDeadline'
import { capitalConditionsReadRetryDelaysMs, useCapitalConditions } from '@capabilities/funds-ledger/ui'

const asOf = '2026-08-18T08:00:00.000Z'
let root: Root | undefined

afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren() })

describe('useCapitalConditions', () => {
  it('freezes one mount as-of, queries exactly once, and retains only the projected state', async () => {
    const querySnapshot = vi.fn(async () => available())
    const page = await renderHook({ querySnapshot }, () => new Date(asOf))
    await flush()

    expect(querySnapshot).toHaveBeenCalledTimes(1)
    expect(querySnapshot).toHaveBeenCalledWith({ asOf })
    expect(page.container.textContent).toContain('$254.9B')
    expect(page.container.textContent).not.toMatch(/observedAt|verifiedAt|raw|https?:/i)
  })

  it('does not requery or recapture the clock after parent rerender', async () => {
    const querySnapshot = vi.fn(async () => ({ state: 'empty', asOf }))
    const now = vi.fn(() => new Date(asOf))
    const page = await renderHook({ querySnapshot }, now)
    await flush()
    const replacementNow = vi.fn(() => new Date('2026-09-01T00:00:00.000Z'))
    await act(async () => page.root.render(createElement(Harness, { client: { querySnapshot }, now: replacementNow })))
    await flush()

    expect(now).toHaveBeenCalledTimes(1)
    expect(replacementNow).not.toHaveBeenCalled()
    expect(querySnapshot).toHaveBeenCalledTimes(1)
  })

  it('re-reads the snapshot, and re-captures the clock, when the panel asks for a reload', async () => {
    const querySnapshot = vi.fn(async () => ({ state: 'empty', asOf }))
    const now = vi.fn(() => new Date(asOf))
    const page = await renderHook({ querySnapshot }, now)
    await flush()
    expect(querySnapshot).toHaveBeenCalledTimes(1)

    await act(async () => page.root.render(createElement(Harness, { client: { querySnapshot }, now, reloadKey: 1 })))
    await flush()

    // A reload is a new read of the current state, so it must not reuse the frozen mount clock.
    expect(querySnapshot).toHaveBeenCalledTimes(2)
    expect(querySnapshot).toHaveBeenLastCalledWith({ asOf })
  })

  // Rule: "not read yet" is neither "nothing" nor "failed". A slow first read must render loading
  // the whole time — an error or an empty view appearing before the read settles is the flash the
  // reader sees as "spinner → failed → data".
  it('stays on loading — never an error or an empty view — until the first read settles', async () => {
    let settle!: (value: unknown) => void
    const page = await renderHook({ querySnapshot: vi.fn(() => new Promise((done) => { settle = done })) }, () => new Date(asOf))
    await flush()
    expect(page.state()).toBe('loading')

    await act(async () => settle(available()))
    await flush()
    expect(page.container.textContent).toContain('$254.9B')
  })

  // Rule: a refresh that fails keeps the readings the reader already has; dropping to an error
  // view makes a transient failure look like the data disappeared.
  it('keeps the last readings when a reload fails, instead of replacing them with an error', async () => {
    let calls = 0
    const querySnapshot = vi.fn(async () => {
      calls += 1
      if (calls === 1) return available()
      throw new Error('read failed')
    })
    const now = vi.fn(() => new Date(asOf))
    const page = await renderHook({ querySnapshot }, now)
    await flush()
    expect(page.state()).toBe('available')

    await act(async () => page.root.render(createElement(Harness, { client: { querySnapshot }, now, reloadKey: 1 })))
    await flush()

    expect(querySnapshot).toHaveBeenCalledTimes(2)
    expect(page.state()).toBe('available')
    expect(page.container.textContent).toContain('$254.9B')
    // Kept, and marked as the previous readings rather than presented as fresh.
    expect(page.stale()).toBe('true')
  })

  // The reported flash: an instant failure followed by data. A read that fails and then succeeds
  // must never paint the error state in between.
  it('never shows a failure for a read that fails once and then succeeds', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const querySnapshot = vi.fn(async () => {
        calls += 1
        if (calls === 1) throw new Error('source still starting')
        return available()
      })
      const page = await renderHook({ querySnapshot }, () => new Date(asOf))
      await flush()
      // First attempt failed; the panel must still say "loading", not "failed".
      expect(page.state()).toBe('loading')

      // 推进虚拟时间要等它挂着的 promise 一起落定；断言等「事实出现」，不等固定轮数。
      await act(async () => { await vi.advanceTimersByTimeAsync(capitalConditionsReadRetryDelaysMs[0]) })

      await vi.waitFor(() => expect(page.state()).toBe('available'))
      expect(querySnapshot).toHaveBeenCalledTimes(2)
      expect(page.container.textContent).toContain('$254.9B')
    } finally { vi.useRealTimers() }
  })

  it('treats a failure after the retries are spent as a real failure, not a permanent spinner', async () => {
    vi.useFakeTimers()
    try {
      const querySnapshot = vi.fn(async () => { throw new Error('down') })
      const page = await renderHook({ querySnapshot }, () => new Date(asOf))
      await flush()
      expect(page.state()).toBe('loading')

      for (const delay of capitalConditionsReadRetryDelaysMs) {
        await act(async () => { await vi.advanceTimersByTimeAsync(delay) })
      }

      await vi.waitFor(() => expect(page.state()).toBe('unavailable'))
      expect(querySnapshot).toHaveBeenCalledTimes(1 + capitalConditionsReadRetryDelaysMs.length)
    } finally { vi.useRealTimers() }
  })

  // A retry re-reads without asking the sources for a new copy, so the reader's second attempt is
  // not spent re-collecting.
  it('re-reads on a retry without waiting for a collection', async () => {
    let calls = 0
    const querySnapshot = vi.fn(async () => {
      calls += 1
      if (calls === 1) return { state: 'empty', asOf }
      return available()
    })
    const now = vi.fn(() => new Date(asOf))
    const page = await renderHook({ querySnapshot }, now)
    await flush()

    await act(async () => page.root.render(createElement(Harness, { client: { querySnapshot }, now, retryKey: 1 })))
    await flush()

    expect(querySnapshot).toHaveBeenCalledTimes(2)
    expect(page.state()).toBe('available')
  })

  // 点「再试一次」= 新一次读已经开始。错误态必须当场让位给 loading，不能一直挂到结果回来——
  // 否则读者点完什么变化都看不到，会以为按钮没生效（用户 2026-12-14「如果是还在读，那应该 loading 啊」）。
  it('leaves the error state as soon as a retry starts', async () => {
    vi.useFakeTimers()
    try {
      const querySnapshot = vi.fn(async (): Promise<unknown> => { throw new Error('down') })
      const now = () => new Date(asOf)
      const page = await renderHook({ querySnapshot }, now)
      await flush()
      for (const delay of capitalConditionsReadRetryDelaysMs) {
        await act(async () => { await vi.advanceTimersByTimeAsync(delay) })
      }
      await vi.waitFor(() => expect(page.state()).toBe('unavailable'))

      // 第二次读挂起：这一刻屏上必须是 loading。
      let settle!: (value: unknown) => void
      querySnapshot.mockImplementation(() => new Promise((done) => { settle = done }))
      await act(async () => page.root.render(createElement(Harness, { client: { querySnapshot }, now, reloadKey: 1 })))
      await flush()
      expect(page.state()).toBe('loading')

      await act(async () => settle(available()))
      await flush()
      expect(page.state()).toBe('available')
    } finally { vi.useRealTimers() }
  })

  it('ignores stale resolution after unmount', async () => {
    let resolve!: (value: unknown) => void
    const page = await renderHook({ querySnapshot: vi.fn(() => new Promise((done) => { resolve = done })) }, () => new Date(asOf))
    await act(async () => page.root.unmount())
    resolve(available())
    await flush()
    expect(page.container.textContent).toBe('')
  })

  it('fails closed for a throwing clock or client', async () => {
    const clock = await renderHook({ querySnapshot: vi.fn() }, (() => { throw new Error('unsafe') }) as never)
    await flush()
    expect(clock.container.textContent).toBe('unavailable')
    await act(async () => clock.root.unmount())
    clock.container.remove()

    // A first read that keeps failing is retried with backoff, then reported once the attempts are
    // spent: the reader sees "failed" only when it is actually failed, not on the first hiccup.
    vi.useFakeTimers()
    try {
      const client = await renderHook({ querySnapshot: async () => { throw new Error('secret') } }, () => new Date(asOf))
      await flush()
      expect(client.state()).toBe('loading')
      for (const delay of capitalConditionsReadRetryDelaysMs) {
        await act(async () => { await vi.advanceTimersByTimeAsync(delay) })
      }
      await vi.waitFor(() => expect(client.state()).toBe('unavailable'))
    } finally { vi.useRealTimers() }
  })
})

async function renderHook(
  client: { querySnapshot: (input: { asOf: string }) => Promise<unknown> },
  now: () => Date,
  signalClient?: { query: (input: { asOf: string }) => Promise<ModuleSignalAnalysisRead> }
) {
  const container = document.createElement('div'); document.body.append(container)
  const localRoot = createRoot(container); root = localRoot
  await act(async () => localRoot.render(createElement(Harness, { client, now, ...(signalClient ? { signalClient } : {}) })))
  return {
    root: localRoot, container,
    state: () => container.querySelector('output')?.getAttribute('data-state') ?? '',
    reason: () => container.querySelector('output')?.getAttribute('data-reason') ?? '',
    stale: () => container.querySelector('output')?.getAttribute('data-stale') ?? '',
    chip: () => container.querySelector('output')?.getAttribute('data-chip') ?? ''
  }
}

function Harness({ client, now, reloadKey, retryKey, signalClient }: { client: { querySnapshot: (input: { asOf: string }) => Promise<unknown> }; now: () => Date; reloadKey?: number; retryKey?: number; signalClient?: { query: (input: { asOf: string }) => Promise<ModuleSignalAnalysisRead> } }) {
  const state = useCapitalConditions({ client: client as never, signalClient: signalClient ?? defaultSignalClient, now, ...(reloadKey === undefined ? {} : { reloadKey }), ...(retryKey === undefined ? {} : { retryKey }) })
  const stale = state.state === 'available' && state.stale ? 'true' : 'false'
  const chip = state.state === 'available' && state.etfSignal ? state.etfSignal.state : ''
  return createElement('output', {
    'data-state': state.state, 'data-stale': stale, 'data-chip': chip,
    'data-reason': state.state === 'unavailable' ? state.reason : ''
  }, state.state === 'available' ? state.currentUsd : state.state)
}

function available() {
  return {
    state: 'available' as const, asOf, etf: { state: 'unavailable' as const }, conclusion: 'partial' as const,
    coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 254_900_000_000, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 1, change30dPercent: 0.01 }
  }
}

async function flush(): Promise<void> { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() }) }

describe('useCapitalConditions · ETF signal chip', () => {
  const signal = {
    version: '1', moduleId: 'etf-flows' as const, ruleId: 'etf-flow-anomaly', asset: 'btc' as const,
    severity: 'medium' as const, observedAt: '2026-08-28T00:00:00.000Z', cadence: { kind: 'trading-day' as const },
    values: {
      cumulativeNetFlowUsd: -150_000_000, baselineUsd: 50_000_000, multiple: -3, thresholdUsd: 125_000_000,
      singleDayNetFlowUsd: -50_000_000, singleDayMultiple: -1, windowDays: 3, coveredDays: 3, requiredDays: 3
    },
    dedupeKey: 'etf-flows:etf-flow-anomaly:btc:2026-08-28', readiness: 'available' as const, triggerOwner: 'module-signal'
  }

  it('asks the module signal read for the same instant as the snapshot, and draws its chip', async () => {
    const window = { unit: 'trading-days' as const, amount: 3, upperBoundMs: null }
    const query = vi.fn(async (): Promise<ModuleSignalAnalysisRead> => ({ state: 'available', signals: [{ signal, window }], droppedInvalid: 0, analysis: { [signal.dedupeKey]: { analysisOffByReader: false, analysisState: 'not-triggered' } } }))
    const page = await renderHook({ querySnapshot: async () => available() }, () => new Date(asOf), { query })
    await flush()

    expect(query).toHaveBeenCalledWith({ asOf })
    expect(page.chip()).toBe('alert')
  })

  // 读不到 ≠ 没事：读取失败有自己的那一态（能重试），不能悄悄消失成「今天没有」。
  it('marks a failed signal read as unreadable instead of a quiet card', async () => {
    const query = vi.fn(async (): Promise<ModuleSignalAnalysisRead> => ({ state: 'unavailable', failureCode: 'query-failed' }))
    const page = await renderHook({ querySnapshot: async () => available() }, () => new Date(asOf), { query })
    await flush()

    expect(page.state()).toBe('available')
    expect(page.chip()).toBe('unreadable')
  })

  it('draws no chip when the rule has nothing to say', async () => {
    const query = vi.fn(async (): Promise<ModuleSignalAnalysisRead> => ({ state: 'available', signals: [], droppedInvalid: 0, analysis: {} }))
    const page = await renderHook({ querySnapshot: async () => available() }, () => new Date(asOf), { query })
    await flush()

    expect(page.chip()).toBe('hidden')
  })
})

describe('a read that never settles does not leave the card spinning', () => {
  it('keeps loading until the deadline, then lands a terminal timeout state — no real sleep', async () => {
    vi.useFakeTimers()
    try {
      // 夹具：永不 resolve，模拟 IPC 挂起。
      const querySnapshot = vi.fn(() => new Promise<never>(() => undefined))
      const page = await renderHook({ querySnapshot }, () => new Date(asOf))
      await act(async () => { await Promise.resolve() })
      // deadline 之前：仍然是加载（不许提前误判成失败）。
      await act(async () => { await vi.advanceTimersByTimeAsync(queryReadDeadlineMs - 1) })
      expect(page.state()).toBe('loading')
      // 到点：落终态，原因码是 timeout（可见文案与失败同一句，不新增句子）。
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
      expect(page.state()).toBe('unavailable')
      expect(page.reason()).toBe('timeout')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the local snapshot is not held behind the signal read', () => {
  // 用户 2026-12-14：本地读是毫秒级，慢的是读口排队；两张表不许被「信号」那一路挡在 loading 后面，
  // 也不许因为信号慢就整卡转圈。
  it('paints the snapshot as soon as it lands, then attaches the chip when the signal lands', async () => {
    let settleSignal!: (value: ModuleSignalAnalysisRead) => void
    const signalQuery = vi.fn(() => new Promise<ModuleSignalAnalysisRead>((done) => { settleSignal = done }))
    const page = await renderHook({ querySnapshot: async () => available() }, () => new Date(asOf), { query: signalQuery })
    await flush()

    // 快照（本地行）已经落定：表立刻可画，不等信号。
    expect(page.state()).toBe('available')
    expect(page.container.textContent).toContain('$254.9B')
    // 信号没回来之前不画牌——「还没判」不是「今天没有」。
    expect(page.chip()).toBe('')

    await act(async () => settleSignal({ state: 'unavailable', failureCode: 'query-failed' }))
    await flush()
    expect(page.state()).toBe('available')
    expect(page.container.textContent).toContain('$254.9B')
    expect(page.chip()).toBe('unreadable')
  })

  it('keeps the readings when the signal read fails', async () => {
    const signalQuery = vi.fn(async (): Promise<ModuleSignalAnalysisRead> => { throw new Error('signal down') })
    const page = await renderHook({ querySnapshot: async () => available() }, () => new Date(asOf), { query: signalQuery })
    await flush()

    expect(page.state()).toBe('available')
    expect(page.container.textContent).toContain('$254.9B')
    expect(page.chip()).toBe('unreadable')
  })

  it('does not let a late signal read overwrite a newer snapshot', async () => {
    const settleSignals: Array<(value: ModuleSignalAnalysisRead) => void> = []
    const signalQuery = vi.fn(() => new Promise<ModuleSignalAnalysisRead>((done) => { settleSignals.push(done) }))
    const querySnapshot = vi.fn(async () => available())
    const now = vi.fn(() => new Date(asOf))
    const page = await renderHook({ querySnapshot }, now, { query: signalQuery })
    await flush()

    // 第二次读替换了屏上那份：第一次读挂着的信号回来时，不许把牌子贴到新数上。
    await act(async () => page.root.render(createElement(Harness, { client: { querySnapshot }, now, reloadKey: 1 })))
    await flush()
    await act(async () => settleSignals[0]?.({ state: 'unavailable', failureCode: 'query-failed' }))
    await flush()

    expect(page.state()).toBe('available')
    expect(page.chip()).toBe('')
  })
})
