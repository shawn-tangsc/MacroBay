import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'
import { candidateGateWakeTextOf } from './candidateGateJob'

const NOW = 50_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const state = { now: NOW }
  const store = createPublishBoardStore(database, () => state.now)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store, state }
}

function submit(
  store: ReturnType<typeof createPublishBoardStore>,
  state: { now: number },
  key: string,
  overrides: Readonly<Record<string, unknown>> = {}
): string {
  state.now += 1_000
  const result = store.submitCandidate({
    pool: 'material', contentKind: 'text', text: `候选 ${key}`,
    providerKind: 'agent', providerId: 'intelligence', providerLabel: '申猴',
    sourceKind: 'news', sourceRef: key, sourceLabel: key, idempotencyKey: key,
    ...overrides
  })
  if (!result.ok) throw new Error(result.detail)
  return result.candidate.id
}

function internal(store: ReturnType<typeof createPublishBoardStore>, state: { now: number }, key: string, providerId: string, sourceRef: string): string {
  return submit(store, state, key, {
    pool: 'view', contentKind: 'text', sourceKind: 'analysis', sourceRef,
    providerId, providerLabel: providerId, sourceLabel: providerId
  })
}

function hot(store: ReturnType<typeof createPublishBoardStore>, state: { now: number }, key: string): string {
  return submit(store, state, key, {
    sourceKind: 'analysis', sourceRef: `square-hot-topic:${key}`, providerId: 'zodiac-monkey',
    providerLabel: '申猴', sourceLabel: key
  })
}

function sessionOf(database: DatabaseSync, id: string): string | null {
  return (database.prepare('select gate_session_id from we_media_candidate where id = ?').get(id) as { gate_session_id: string | null }).gate_session_id
}

afterEach(() => {
  setCandidateToolPort(undefined)
})

describe('§9.46 候选初读队列：内部分析观点优先与普通防饿死', () => {
  it('每批 5 条：内部分析先占最多 4 席、普通至少 1 席；同组 FIFO；旧申猴 analysis 热点不误判为内部分析', () => {
    const { database, store, state } = seeded()
    const ordOldest = submit(store, state, 'ord-oldest')
    const hotCandidate = hot(store, state, 'hot-old')
    const in1 = internal(store, state, 'in-1', 'zodiac-dragon', 'analysis-run:mi-ar-in-1')
    const in2 = internal(store, state, 'in-2', 'zodiac-dog', 'analysis-run:mi-ar-in-2')
    const in3 = internal(store, state, 'in-3', 'zodiac-rooster', 'analysis-run:mi-ar-in-3')
    const in4 = internal(store, state, 'in-4', 'zodiac-ox', 'calendar-interpretation:evt-1:cpi:zh-CN')
    const in5 = internal(store, state, 'in-5', 'zodiac-dragon', 'analysis-run:mi-ar-in-5')
    const ord2 = submit(store, state, 'ord-2')
    const sessions = ['s1', 's2', 's3', 's4', 's5'].map((key) => `sess-${key}`)
    const claimed = store.claimNextPendingGates(sessions)
    expect(claimed.map((entry) => entry.candidate.id)).toEqual([in1, in2, in3, in4, ordOldest])
    expect(claimed.map((entry) => entry.sessionId)).toEqual(sessions)
    for (const id of [in1, in2, in3, in4, ordOldest]) expect(sessionOf(database, id)).not.toBeNull()
    for (const id of [in5, hotCandidate, ord2]) expect(sessionOf(database, id)).toBeNull()
    expect(claimed.map((entry) => entry.candidate.id)).not.toContain(hotCandidate)
  })

  it('内部分析 1 条 + 普通多条：本批 1+4，普通按 FIFO 补满', () => {
    const { store, state } = seeded()
    const ords = ['o1', 'o2', 'o3', 'o4', 'o5'].map((key) => submit(store, state, key))
    const inOnly = internal(store, state, 'in-one', 'zodiac-dog', 'analysis-run:mi-ar-one')
    const claimed = store.claimNextPendingGates(['c1', 'c2', 'c3', 'c4', 'c5'])
    expect(claimed.map((entry) => entry.candidate.id)).toEqual([inOnly, ...ords.slice(0, 4)])
  })

  it('混合首批 4+1 后：剩余内部分析按 FIFO 在下一批仍先于剩余普通', () => {
    const { database, store, state } = seeded()
    const ord1 = submit(store, state, 'next-ord-1')
    const ord2 = submit(store, state, 'next-ord-2')
    const ins = ['n1', 'n2', 'n3', 'n4', 'n5'].map((key) => internal(store, state, `next-${key}`, 'zodiac-dragon', `analysis-run:mi-ar-next-${key}`))
    const first = store.claimNextPendingGates(['d1', 'd2', 'd3', 'd4', 'd5'])
    expect(first.map((entry) => entry.candidate.id)).toEqual([...ins.slice(0, 4), ord1])
    // 第一批各自判完释放后，下一批仍内部分析先占 + 普通至少 1 席。
    for (const entry of first) {
      const decided = store.decideCandidate({
        candidateId: entry.candidate.id, sessionId: entry.sessionId, outcome: 'reject', canWrite: 'unwritable',
        validityKind: 'none', score: { audience: 2, hook: 1, wallet: 1, timing: 1, source: 1, writable: 1 }, reason: '普通初读'
      })
      expect(decided).toMatchObject({ ok: true })
      expect(sessionOf(database, entry.candidate.id)).toBeNull()
    }
    const second = store.claimNextPendingGates(['e1', 'e2', 'e3'])
    expect(second.map((entry) => entry.candidate.id)).toEqual([ins[4], ord2])
  })

  it('普通待初评为空：内部分析可占满 5 席，余量仍留 pending 等下一批', () => {
    const { database, store, state } = seeded()
    const ids = ['1', '2', '3', '4', '5', '6'].map((index) =>
      internal(store, state, `in-only-${index}`, index === '3' ? 'zodiac-ox' : 'zodiac-rooster',
        index === '3' ? 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z' : `analysis-run:mi-ar-only-${index}`))
    const claimed = store.claimNextPendingGates(['a1', 'a2', 'a3', 'a4', 'a5'])
    expect(claimed.map((entry) => entry.candidate.id)).toEqual(ids.slice(0, 5))
    expect(sessionOf(database, ids[5]!)).toBeNull()
  })

  it('无内部分析时候选行为与旧完全一致：普通（含旧申猴 analysis 热点）按最老 FIFO 领满 5 条', () => {
    const { database, store, state } = seeded()
    const ids: string[] = []
    ids.push(submit(store, state, 'plain-1'))
    ids.push(hot(store, state, 'hot-old'))
    ids.push(submit(store, state, 'plain-2'))
    ids.push(submit(store, state, 'plain-3'))
    ids.push(submit(store, state, 'plain-4'))
    ids.push(submit(store, state, 'plain-5'))
    const claimed = store.claimNextPendingGates(['b1', 'b2', 'b3', 'b4', 'b5'])
    expect(claimed.map((entry) => entry.candidate.id)).toEqual(ids.slice(0, 5))
    expect(sessionOf(database, ids[5]!)).toBeNull()
  })

  it('单条 claimNextPendingGate 也先领内部分析；叫醒文案标高优先级但不改逐条独立 read→decide 规则', () => {
    const { store, state } = seeded()
    submit(store, state, 'ordinary-first')
    const internalId = internal(store, state, 'internal-first', 'zodiac-dragon', 'analysis-run:mi-ar-single')
    const claimed = store.claimNextPendingGate('sess-single')
    expect(claimed?.candidate.id).toBe(internalId)
    const text = candidateGateWakeTextOf([{ candidate: claimed!.candidate, sessionId: 'sess-single', attempts: claimed!.attempts }])
    expect(text).toContain('【高优先级 · 内部分析】')
    expect(text).toContain('read_post_candidate({ gateSessionId, candidateId })')
    expect(text).toContain('每条用自己的 gateSessionId')
  })

  it('丑牛 calendar-broadcast 素材（material）不因内部分析来源优先；只认 pool=view + 四家 providerId + 三前缀', () => {
    const { store, state } = seeded()
    const broadcast = submit(store, state, 'ox-broadcast', {
      pool: 'material', sourceKind: 'analysis', sourceRef: 'calendar-broadcast:evt-1:2026-12-26T13:30:00.000Z',
      providerId: 'zodiac-ox', providerLabel: '丑牛 · 事件监听台', sourceLabel: '丑牛 · 事件监听台'
    })
    const news = submit(store, state, 'plain-news')
    const internalId = internal(store, state, 'internal-view', 'zodiac-dragon', 'analysis-run:mi-ar-view')
    const claimed = store.claimNextPendingGates(['x1', 'x2'])
    // 正确：内部分析 1 + 普通里最老的丑牛播报；若把 material 播报误判内部分析，会领成播报 + 普通新闻。
    expect(claimed.map((entry) => entry.candidate.id)).toEqual([internalId, broadcast])
    expect(claimed.map((entry) => entry.candidate.id)).not.toContain(news)
  })

  it('providerId 非四家或 sourceRef 非三前缀都不优先，四家 view + 内部分析前缀才优先', () => {
    const { store, state } = seeded()
    const wrongProvider = submit(store, state, 'wrong-provider', {
      pool: 'view', sourceKind: 'analysis', sourceRef: 'analysis-run:mi-ar-fake', providerId: 'intelligence', providerLabel: '申猴', sourceLabel: '申猴'
    })
    const wrongRef = submit(store, state, 'wrong-ref', {
      pool: 'view', sourceKind: 'analysis', sourceRef: 'topic:not-internal', providerId: 'zodiac-dragon', providerLabel: '辰龙 · 宏观研究所', sourceLabel: '辰龙 · 宏观研究所'
    })
    const trueInternal = internal(store, state, 'true-internal', 'zodiac-dragon', 'analysis-run:mi-ar-true')
    const claimed = store.claimNextPendingGates(['y1', 'y2'])
    expect(claimed.map((entry) => entry.candidate.id)).toEqual([trueInternal, wrongProvider])
    expect(claimed.map((entry) => entry.candidate.id)).not.toContain(wrongRef)
  })

  it('内部分析不豁免初读：弱判照样 reject、不入池', async () => {
    const { store, state } = seeded()
    const id = internal(store, state, 'weak-internal', 'zodiac-rooster', 'analysis-run:mi-ar-weak')
    const session = 'sess-weak'
    expect(store.claimNextPendingGate(session)?.candidate.id).toBe(id)
    const decided = store.decideCandidate({
      candidateId: id, sessionId: session, outcome: 'reject', canWrite: 'unwritable',
      validityKind: 'none', score: { audience: 1, hook: 1, wallet: 1, timing: 1, source: 1, writable: 1 },
      reason: '例行震荡、轻仓等确认，无明确方向和失效条件'
    })
    expect(decided).toEqual({ ok: true, status: 'rejected' })
    expect(store.candidateDetail(id)).toMatchObject({ status: 'rejected', statusReason: '例行震荡、轻仓等确认，无明确方向和失效条件' })
    expect(store.candidateBoard().pools.view.items.some((item) => item.id === id)).toBe(false)
  })
})
