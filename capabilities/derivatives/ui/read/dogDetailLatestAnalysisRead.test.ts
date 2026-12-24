import { describe, expect, it, vi } from 'vitest'

import {
  readDogDetailLatestAnalysis,
  type DogDetailLatestAnalysisHost
} from './dogDetailLatestAnalysisRead'

/**
 * 「最近分析结论」读口投影（2026-12-25 规格 v2 §5/§7）：
 * 最新一次运行的状态、最近一条可读结论、以及「最新一次在跑/失败时保留上一条」的口径。
 */
const row = (workKey: string, status: string, occurredAt: string, seq: number) => ({
  workKey, status, occurredAt, seq, actorKey: 'zodiac-dog', eventKind: 'ai-action', titleKey: 'x', titleParams: {}
})

const detail = (paragraphs: readonly string[], extra: Readonly<Record<string, unknown>> = {}) => ({
  state: 'available',
  detail: {
    workKey: 'x',
    items: [],
    bodyState: 'ok',
    analysisBody: { paragraphs, triggerReason: '资金费率结算点快评' },
    ...extra
  }
})

function hostOf(rows: readonly unknown[], details: Readonly<Record<string, unknown>>): {
  host: DogDetailLatestAnalysisHost
  list: ReturnType<typeof vi.fn>
  detail: ReturnType<typeof vi.fn>
} {
  const list = vi.fn(async (input?: unknown) => {
    // 按真实 list 读口的 event_kind 过滤口径：传了 eventKinds 就只返回匹配的行。
    const kinds = (input as { eventKinds?: readonly string[] } | undefined)?.eventKinds
    const items = kinds === undefined
      ? rows
      : rows.filter((item) => kinds.includes(String((item as { eventKind?: unknown }).eventKind ?? '')))
    return { state: 'available', page: { items } }
  })
  const detailFn = vi.fn(async (workKey: string) => details[workKey] ?? { state: 'unavailable' })
  return { host: { list, detail: detailFn }, list, detail: detailFn }
}

describe('戌狗最近分析结论读口', () => {
  it('list 不按 eventKind 过滤（新分析行 event_kind=work），按角色取 20 条、不带 reportableOnly', async () => {
    const { host, list } = hostOf([], {})
    await readDogDetailLatestAnalysis({ host })
    expect(list).toHaveBeenCalledWith({
      actorKeys: ['zodiac-dog'],
      limit: 20,
      includeUnproductive: true
    })
    expect(list.mock.calls[0]![0]).not.toHaveProperty('eventKinds')
    expect(list.mock.calls[0]![0]).not.toHaveProperty('reportableOnly')
  })

  it('真实 list 形状：event_kind=work 的新行与旧 ai-action 行都算分析行；非 run 行被筛掉', async () => {
    const rows = [
      // 最新的这一条不是分析运行行（别的 work 行）：不能顶掉最近分析结论。
      { ...row('positioning:daily:BTC:2026-12-25T06:00:00.000Z', 'succeeded', '2026-12-25T06:00:00.000Z', 30), eventKind: 'work' },
      // 统一写入口落的新分析行：event_kind=work，workKey=run:<runId>，detailRef={runId}。
      { ...row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 20), eventKind: 'work', detailRef: { runId: 'new' } },
      // 旧记录：event_kind=ai-action，只有 workKey 是 run:。
      { ...row('run:old', 'succeeded', '2026-12-25T04:30:00.000Z', 10), eventKind: 'ai-action' }
    ]
    const { host } = hostOf(rows, {
      'run:new': detail(['新行结论。']),
      'run:old': detail(['旧行结论。'])
    })
    expect(await readDogDetailLatestAnalysis({ host })).toEqual({
      state: 'ready',
      conclusion: {
        workKey: 'run:new',
        paragraphs: ['新行结论。'],
        triggerReason: '资金费率结算点快评',
        occurredAt: '2026-12-25T05:30:00.000Z',
        running: false,
        latestFailed: false
      }
    })
    // 只留旧 ai-action 行时同样能读到。
    const legacy = hostOf([rows[2]!], { 'run:old': detail(['旧行结论。']) })
    expect(await readDogDetailLatestAnalysis({ host: legacy.host })).toMatchObject({
      state: 'ready',
      conclusion: { workKey: 'run:old', paragraphs: ['旧行结论。'] }
    })
    // 只有 detailRef.runId、workKey 不以 run: 开头的行也认（按规格 OR 条件）。
    const byRef = hostOf(
      [{ ...row('analysis:other', 'succeeded', '2026-12-25T05:30:00.000Z', 20), eventKind: 'work', detailRef: { runId: 'other' } }],
      { 'analysis:other': detail(['按 runId 认出来的结论。']) }
    )
    expect(await readDogDetailLatestAnalysis({ host: byRef.host })).toMatchObject({
      state: 'ready',
      conclusion: { workKey: 'analysis:other', paragraphs: ['按 runId 认出来的结论。'] }
    })
  })

  it('没有运行：empty（不是读失败）', async () => {
    const { host } = hostOf([], {})
    expect(await readDogDetailLatestAnalysis({ host })).toEqual({ state: 'empty' })
  })

  it('最新一次成功且正文可读：ready，带本条时刻与触发来源；旧四段原样保留', async () => {
    const { host } = hostOf([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail(['第一段', '第二段', '第三段', '第四段'])
    })
    expect(await readDogDetailLatestAnalysis({ host })).toEqual({
      state: 'ready',
      conclusion: {
        workKey: 'run:new',
        paragraphs: ['第一段', '第二段', '第三段', '第四段'],
        triggerReason: '资金费率结算点快评',
        occurredAt: '2026-12-25T05:30:00.000Z',
        running: false,
        latestFailed: false
      }
    })
  })

  it('最新一次运行中且没有上一条：running；有上一条则显示上一条并标 running', async () => {
    const runningOnly = hostOf([row('run:run', 'running', '2026-12-25T06:00:00.000Z', 20)], {})
    expect(await readDogDetailLatestAnalysis({ host: runningOnly.host })).toEqual({ state: 'running' })

    const withPrevious = hostOf(
      [
        row('run:run', 'running', '2026-12-25T06:00:00.000Z', 20),
        row('run:prev', 'succeeded', '2026-12-25T05:30:00.000Z', 10)
      ],
      { 'run:prev': detail(['上一条结论']) }
    )
    expect(await readDogDetailLatestAnalysis({ host: withPrevious.host })).toEqual({
      state: 'ready',
      conclusion: {
        workKey: 'run:prev',
        paragraphs: ['上一条结论'],
        triggerReason: '资金费率结算点快评',
        occurredAt: '2026-12-25T05:30:00.000Z',
        running: true,
        latestFailed: false
      }
    })
  })

  it('最新一次失败/跳过且没有上一条：failed；有上一条则保留上一条并标 latestFailed', async () => {
    const failedOnly = hostOf([row('run:bad', 'failed', '2026-12-25T06:00:00.000Z', 20)], {})
    expect(await readDogDetailLatestAnalysis({ host: failedOnly.host })).toEqual({ state: 'failed' })

    const withPrevious = hostOf(
      [
        row('run:skip', 'skipped', '2026-12-25T06:00:00.000Z', 20),
        row('run:prev', 'succeeded', '2026-12-25T05:30:00.000Z', 10)
      ],
      { 'run:prev': detail(['上一条结论']) }
    )
    expect(await readDogDetailLatestAnalysis({ host: withPrevious.host })).toEqual({
      state: 'ready',
      conclusion: {
        workKey: 'run:prev',
        paragraphs: ['上一条结论'],
        triggerReason: '资金费率结算点快评',
        occurredAt: '2026-12-25T05:30:00.000Z',
        running: false,
        latestFailed: true
      }
    })
  })

  it('最新一次成功但正文过期 / 在别的库：unreadable 分开报', async () => {
    for (const bodyState of ['expired', 'unknown'] as const) {
      const { host } = hostOf([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
        'run:new': detail([], { bodyState, analysisBody: undefined })
      })
      expect(await readDogDetailLatestAnalysis({ host })).toEqual({ state: 'unreadable', bodyState })
    }
  })

  it('最新一次成功但没有可读段落（bodyState 正常）：no-conclusion，不写成读失败', async () => {
    const { host } = hostOf([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail([], { analysisBody: { paragraphs: ['', '  '] } })
    })
    expect(await readDogDetailLatestAnalysis({ host })).toEqual({ state: 'no-conclusion' })
  })

  it('detailUnavailable / 最新一次 detail 读失败：error（读不到，不写成没有结论）', async () => {
    const unavailable = hostOf([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail(['x'], { detailUnavailable: true })
    })
    expect(await readDogDetailLatestAnalysis({ host: unavailable.host })).toEqual({ state: 'error' })

    const failing = hostOf([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {})
    failing.detail.mockRejectedValue(new Error('boom'))
    expect(await readDogDetailLatestAnalysis({ host: failing.host })).toEqual({ state: 'error' })
  })

  it('list 读失败 / 返回 unavailable / 没有桥：error', async () => {
    const failing = { list: vi.fn(async () => { throw new Error('boom') }), detail: vi.fn() }
    expect(await readDogDetailLatestAnalysis({ host: failing })).toEqual({ state: 'error' })
    const unavailable = { list: vi.fn(async () => ({ state: 'unavailable' })), detail: vi.fn() }
    expect(await readDogDetailLatestAnalysis({ host: unavailable })).toEqual({ state: 'error' })
    const globals = globalThis as { window?: unknown }
    const original = globals.window
    globals.window = {}
    try {
      expect(await readDogDetailLatestAnalysis()).toEqual({ state: 'error' })
    } finally {
      globals.window = original
    }
  })

  it('最新一次成功时只看它自己：不再往前翻更老的结论', async () => {
    const { host, detail: detailFn } = hostOf(
      [
        row('run:new', 'succeeded', '2026-12-25T06:00:00.000Z', 20),
        row('run:old', 'succeeded', '2026-12-25T05:30:00.000Z', 10)
      ],
      { 'run:new': detail([], { bodyState: 'expired', analysisBody: undefined }), 'run:old': detail(['旧结论']) }
    )
    expect(await readDogDetailLatestAnalysis({ host })).toEqual({ state: 'unreadable', bodyState: 'expired' })
    expect(detailFn).toHaveBeenCalledTimes(1)
    expect(detailFn).toHaveBeenCalledWith('run:new')
  })
})
