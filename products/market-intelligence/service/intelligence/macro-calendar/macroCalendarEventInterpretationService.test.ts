import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import type { MacroCalendarRepository } from './macroCalendarRepository'
import type { MacroCalendarRevision } from './macroCalendarContracts'
import { createMacroCalendarInterpretationService } from './macroCalendarEventInterpretationService'
import { migrateMacroCalendarSchema } from './macroCalendarSchema'
import { writeCalendarInterpretation } from './interpretation/calendarEventInterpretationStore'
import { calendarInterpretationDataKey as dataKeyOfValues } from './interpretation/calendarEventInterpretationPolicy'

/**
 * 解读服务的档/值门控（产品 2026-11-25 成本护栏）。
 *
 * 两条都必须在**服务侧**成立，不能只在界面：
 * - 没有实际值不生成——没发布就没有「这次偏了多少」可讲，调模型只会写出一段「尚未公布」；
 * - 低档与未分级不生成（由生成器的档门控保证，这里确认服务没有绕开它去伪造结果）。
 */
const now = '2026-11-13T14:00:00.000Z'

function revision(over: Partial<MacroCalendarRevision> = {}): MacroCalendarRevision {
  return {
    revisionId: 'r-1', eventKey: 'US.CPI.RELEASE.2026-M10', releaseGroupKey: 'g', eventFamily: 'consumer-price-index',
    eventNameKey: 'cpi', countryCode: 'US', importanceGrade: 'high', periodKey: '2026-M10', lifecycleState: 'released',
    revisionKind: 'official-release', scheduledDate: '2026-11-13', scheduledAt: '2026-11-13T13:30:00.000Z',
    detectedAt: now, recordedAt: now, providerId: 'macro-calendar-bls', descriptorId: 'd', sourceUrl: 'u',
    evidenceHash: 'e', evidenceRefs: [], snapshotHash: 's', parserVersion: 'v', caveats: [],
    actual: { displayValue: '3.2%' }, previous: { displayValue: '3.0%' },
    ...over
  } as MacroCalendarRevision
}

function service(rows: Partial<MacroCalendarRevision> = {}) {
  const generate = vi.fn(async (_input: unknown) => ({ state: 'ready' as const, text: 't', generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'], cached: false }))
  const repository = {
    getEffectiveEventAsOf: () => revision(rows),
    listEffectiveMonthAsOf: () => []
  } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
  return {
    generate,
    service: createMacroCalendarInterpretationService({
      repository, database: undefined as never, now: () => now,
      generator: { generate } as never
    })
  }
}

describe('calendarEventInterpretationService: 没有实际值不生成', () => {
  it('未发布 / 实际值为空：请求返回 absent，一次模型调用都不发', async () => {
    for (const rows of [{ actual: undefined }, { actual: { displayValue: '   ' } }] as const) {
      const h = service(rows)
      expect(await h.service.request({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })).toMatchObject({ state: 'absent' })
      expect(h.service.read({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })).toMatchObject({ state: 'absent' })
      expect(h.generate).not.toHaveBeenCalled()
    }
  })

  it('有实际值才交给生成器，并把族与档带过去（计数要用）', async () => {
    const h = service()
    const result = await h.service.request({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    expect(result.state).toBe('ready')
    expect(h.generate).toHaveBeenCalledTimes(1)
    const input = h.generate.mock.calls[0]![0] as unknown as { family: string; importance: string; trigger: string }
    expect(input.family).toBe('CPI')
    expect(input.importance).toBe('high')
    expect(input.trigger).toBe('request')
  })

  it('高档后台补生成走 auto：同一份数据不再请求（读侧先说 ready）', async () => {
    const h = service()
    await h.service.backfill({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    expect((h.generate.mock.calls[0]![0] as unknown as { trigger: string }).trigger).toBe('auto')
  })
})
/**
 * 有效事件读口合并进来的值（2026-12-10 事故）：revisions 里今天 CPI 是 `scheduled`、没有 actual，
 * 合并后的值只在月页/详情那一份读口里。补生成把那一份 facts 交进来，就必须当「有实际值」生成，
 * 而不是照 revisions 判成 absent。
 */
describe('合并值优先于 revisions 的 lifecycle', () => {
  it('revisions 没有实际值 + 有效事件读口给了 actual：照常生成', async () => {
    const h = service({ lifecycleState: 'scheduled', actual: undefined })
    const facts = { actual: '3.7%', consensus: '3.7%', previous: '3.6%', scheduledDate: '2026-12-10' }
    // 没有 facts 时仍然是「没有实际值不生成」（原口径不动）。
    expect(await h.service.backfill({ eventKey: 'US.CPI.NSA.YOY.2026-11', locale: 'zh-CN' })).toMatchObject({ state: 'absent' })
    expect(h.generate).not.toHaveBeenCalled()
    const result = await h.service.backfill({ eventKey: 'US.CPI.NSA.YOY.2026-11', locale: 'zh-CN' }, facts)
    expect(result.state).toBe('ready')
    expect(h.generate).toHaveBeenCalledTimes(1)
    const input = h.generate.mock.calls[0]![0] as unknown as { values: { actual?: string; consensus?: string } }
    expect(input.values).toMatchObject({ actual: '3.7%', consensus: '3.7%' })
  })

  it('只有预期、合并值里也没有 actual：仍然不生成', async () => {
    const h = service({ lifecycleState: 'scheduled', actual: undefined })
    expect(await h.service.backfill({ eventKey: 'US.CPI.NSA.YOY.2026-11', locale: 'zh-CN' },
      { actual: '  ', consensus: '3.7%' })).toMatchObject({ state: 'absent' })
    expect(h.generate).not.toHaveBeenCalled()
  })
})

/**
 * revisions 里没有这一条时的生成（2026-12-10 真库：CPI 只有标准表已发布行、没有 revisions 行）。
 * 有实际值 + 指标键就照常生成；缺一个就与原来一样 absent，不编。
 */
describe('revisions 没有这一条：用有效事件给出的事实生成', () => {
  function bareService() {
    const generate = vi.fn(async () => ({ state: 'ready' as const, text: 't', generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'], cached: false }))
    const repository = {
      getEffectiveEventAsOf: () => undefined,
      listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    return {
      generate,
      service: createMacroCalendarInterpretationService({
        repository, database: undefined as never, now: () => now, generator: { generate } as never
      })
    }
  }

  it('有实际值 + 指标键 → 生成；族与档从指标键判', async () => {
    const h = bareService()
    const result = await h.service.backfill({ eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11', locale: 'zh-CN' }, {
      actual: '3.7%', consensus: '3.7%', previous: '3.6%', metricKey: 'US.CPI.NSA.YOY',
      title: 'CPI 年率', country: 'US', importance: 'high', periodKey: '2026-M11', scheduledDate: '2026-12-10'
    })
    expect(result.state).toBe('ready')
    const input = (h.generate.mock.calls[0] as unknown as [unknown])[0] as { family: string; importance: string; values: unknown }
    expect(input.family).toBe('CPI')
    expect(input.importance).toBe('high')
    expect(input.values).toMatchObject({ actual: '3.7%' })
  })

  it('没有实际值或没有指标键 → absent，一次模型调用都不发', async () => {
    const h = bareService()
    expect(await h.service.backfill({ eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11', locale: 'zh-CN' },
      { actual: ' ', metricKey: 'US.CPI.NSA.YOY' })).toMatchObject({ state: 'absent' })
    expect(await h.service.backfill({ eventKey: 'X.RELEASE.2026-M11', locale: 'zh-CN' },
      { actual: '3.7%' })).toMatchObject({ state: 'absent' })
    expect(h.generate).not.toHaveBeenCalled()
  })
})

/**
 * 「这条自动路径还会不会再试」的判据（2026-12-11 真机）：作业拿它剔掉白吃名额的候选。
 *
 * 这条判据以前**一条用例都没有**——作业侧的用例把它整个 stub 掉了（`blockedToday` 返回布尔），
 * 于是「没有行也被判成挡住」这种错法在真机上把 48 条候选全吃掉，用例却是绿的。
 * 现在用真 SQLite 走存储读口：没有行＝没解读过＝该试。
 */
describe('autoRetryBlock：没有行不算挡住', () => {
  function database(): DatabaseSync {
    const db = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(db as never, (sql) => db.exec(sql))
    return db
  }

  function serviceOn(db: DatabaseSync) {
    const repository = {
      getEffectiveEventAsOf: () => undefined,
      listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    return createMacroCalendarInterpretationService({
      repository, database: db, now: () => now, generator: { generate: vi.fn() } as never
    })
  }

  function write(db: DatabaseSync, eventKey: string, state: 'ready' | 'failed', generatedAt: string): void {
    writeCalendarInterpretation(db, {
      eventKey, dataKey: 'data-key', locale: 'zh-CN', state, generatedAt,
      snapshotHash: 's', evidenceScope: ['event']
    })
  }

  it('库里没有这一条 → 不挡（没解读过就是该试）', () => {
    const db = database()
    const block = serviceOn(db).autoRetryBlock({ eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11', locale: 'zh-CN' })
    expect(block).toEqual({ blocked: false })
  })

  it('今天写下的失败行 → 挡住，并把那行的 generated_at 交出来（日志要知道是谁吃了名额）', () => {
    const db = database()
    write(db, 'US.CORE_CPI.SA.MOM.RELEASE.2026-M11', 'failed', now)
    const block = serviceOn(db).autoRetryBlock({ eventKey: 'US.CORE_CPI.SA.MOM.RELEASE.2026-M11', locale: 'zh-CN' })
    expect(block).toEqual({ blocked: true, latestGeneratedAt: now })
  })

  it('昨天的失败行、今天的 ready 行 → 都不挡', () => {
    const db = database()
    write(db, 'US.AHE.NSA.YOY.RELEASE.2026-M10', 'failed', '2026-11-12T14:00:00.000Z')
    write(db, 'US.CORE_CPI.SA.LEVEL.RELEASE.2026-M11', 'ready', now)
    const service = serviceOn(db)
    expect(service.autoRetryBlock({ eventKey: 'US.AHE.NSA.YOY.RELEASE.2026-M10', locale: 'zh-CN' }))
      .toEqual({ blocked: false })
    expect(service.autoRetryBlock({ eventKey: 'US.CORE_CPI.SA.LEVEL.RELEASE.2026-M11', locale: 'zh-CN' }))
      .toEqual({ blocked: false })
  })
})

/**
 * 出稿通知（用户 2026-12-11）：殿那一行靠它写在出稿那一刻——不是失败时、也不是重试时。
 */
describe('onReady：只有出稿那一刻通知一次', () => {
  function wired() {
    const onReady = vi.fn()
    const generate = vi.fn(async () => ({
      state: 'ready' as const, text: 't', generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'], cached: false
    }))
    const repository = {
      getEffectiveEventAsOf: () => revision(),
      listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    return {
      onReady,
      service: createMacroCalendarInterpretationService({
        repository, database: undefined as never, now: () => now,
        generator: { generate } as never, onReady
      })
    }
  }

  it('出稿 → 通知一次，带事件键/dataKey/出稿时刻/语言', async () => {
    const h = wired()
    await h.service.backfill({ eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11', locale: 'zh-CN' })
    expect(h.onReady).toHaveBeenCalledTimes(1)
    expect(h.onReady.mock.calls[0]![0]).toMatchObject({
      eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11', generatedAt: now, locale: 'zh-CN',
      dataKey: expect.stringMatching(/^[0-9a-f]{64}$/u)
    })
  })

  it('没实际值（absent）→ 一次都不通知', async () => {
    const onReady = vi.fn()
    const repository = {
      getEffectiveEventAsOf: () => revision({ actual: undefined }),
      listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    const service = createMacroCalendarInterpretationService({
      repository, database: undefined as never, now: () => now,
      generator: { generate: vi.fn() } as never, onReady
    })
    expect(await service.backfill({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })).toMatchObject({ state: 'absent' })
    expect(onReady).not.toHaveBeenCalled()
  })
})

/**
 * 身份只留一种（2026-12-11）：存储身份是读者那一侧的 UUID；revisions 形状的键只当内部查询用。
 */
describe('身份：存储按 UUID，revisions 那侧按老键查', () => {
  it('带 facts 时，revisions 查询用「指标码.RELEASE.期次」，不用 UUID', () => {
    const seen: string[] = []
    const repository = {
      getEffectiveEventAsOf: (input: { eventKey: string }) => { seen.push(input.eventKey); return undefined },
      listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    const database = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
    const service = createMacroCalendarInterpretationService({
      repository, database, now: () => now, generator: { generate: vi.fn() } as never
    })
    service.read({ eventKey: 'uuid-abc', locale: 'zh-CN' }, {
      actual: '3.7%', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-M11', importance: 'high'
    })
    expect(seen).toEqual(['US.CPI.NSA.YOY.RELEASE.2026-M11'])
    database.close()
  })

  it('抽屉那条路径（只有 UUID、没有值）→ 读到这条事件最后出稿的正文', () => {
    const database = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
    writeCalendarInterpretation(database, {
      eventKey: 'uuid-abc', dataKey: 'k1', locale: 'zh-CN', state: 'ready',
      text: '美国11月CPI同比为3.7%，与预期一致。', generatedAt: now, snapshotHash: 's', evidenceScope: ['event']
    })
    const repository = {
      getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    const service = createMacroCalendarInterpretationService({
      repository, database, now: () => now, generator: { generate: vi.fn() } as never
    })
    const view = service.read({ eventKey: 'uuid-abc', locale: 'zh-CN' })
    expect(view.state).toBe('ready')
    expect(view.state === 'ready' ? view.text : '').toContain('3.7%')
    // 没有成品的事件仍然是 absent，不编一条。
    expect(service.read({ eventKey: 'uuid-none', locale: 'zh-CN' })).toMatchObject({ state: 'absent' })
    database.close()
  })
})

/**
 * 两条路径共用一个写点（2026-12-11 真机：殿里比解读 ready 少 11 条）。
 * `request`（读者手动请求/重试）与 `backfill`（补生成）都走 `generate()`，出稿都得写殿。
 */
describe('手动请求那条路径也写出稿通知', () => {
  function wired() {
    const onReady = vi.fn()
    const repository = {
      getEffectiveEventAsOf: () => revision(),
      listEffectiveMonthAsOf: () => []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    const service = createMacroCalendarInterpretationService({
      repository, database: undefined as never, now: () => now, onReady,
      generator: { generate: async () => ({
        state: 'ready' as const, text: 't', generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'], cached: false
      }) } as never
    })
    return { onReady, service }
  }

  it('request 出稿 → 也会写殿（与补生成同一处）', async () => {
    const h = wired()
    await h.service.request({ eventKey: 'uuid-manual', locale: 'zh-CN' })
    expect(h.onReady).toHaveBeenCalledTimes(1)
    expect(h.onReady.mock.calls[0]![0]).toMatchObject({ eventKey: 'uuid-manual', locale: 'zh-CN' })
  })
})

/**
 * **手动重生成走同一条链**（用户 2026-12-13）：已出稿的行再请求一次 → 服务真的把
 * `regenerate + 新版本号` 交给生成器，出稿后仍由**同一个 onReady** 通知（殿行/推送/delivered 由它一处做）。
 * 红证：把重生成改成返回缓存，或另开一条不经过 onReady 的分支 → 这两条断言红。
 */
describe('重生成：同一函数、同一条 onReady 链', () => {
  it('ready 行再请求 → 生成器收到 regenerate + generation 2；onReady 收到同一版本号', async () => {
    const database = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
    const onReady = vi.fn()
    const generate = vi.fn(async (_input: unknown) => ({ state: 'ready' as const, text: '新稿', generatedAt: now,
      snapshotHash: 'h', evidenceScope: ['event'], cached: false }))
    const repository = {
      getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: []
    } as unknown as Pick<MacroCalendarRepository, 'getEffectiveEventAsOf' | 'listEffectiveMonthAsOf'>
    const service = createMacroCalendarInterpretationService({
      repository, database, now: () => now, generator: { generate } as never, onReady })
    // 先造一份第一版 ready（dataKey 用与服务同一份指纹算法）。
    const resolved = service.read({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    expect(resolved.state).toBe('absent')
    const dataKey = dataKeyOfValues({ actual: '3.2%', previous: '3.0%' })
    writeCalendarInterpretation(database, { eventKey: 'US.CPI.RELEASE.2026-M10', dataKey, locale: 'zh-CN',
      generation: 1, state: 'ready', text: '旧稿', generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'] })

    const view = await service.request({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    expect(view.state).toBe('ready')
    const generatorInput = generate.mock.calls[0]![0] as { regenerate?: boolean; generation?: number }
    expect(generatorInput, '重生成要真的让生成器重跑').toMatchObject({ regenerate: true, generation: 2 })
    expect(onReady, '同一处 onReady 通知一次').toHaveBeenCalledTimes(1)
    expect((onReady.mock.calls[0]![0] as { generation?: number }).generation).toBe(2)
    database.close()
  })
})

/**
 * **点了没反应要能查、要能说原因、要留一条上下文**（用户 2026-12-13）：
 * 早退点带原因码 + 一行具名日志；真跑模型的那一次开一条 part，跑完留一条结束消息；
 * 只读（不在点击那一路）不开 part。
 */
describe('request 诊断：原因码、日志、part', () => {
  const partPorts = () => {
    const created: string[] = []
    const appended: Array<{ sessionId: string; messages: Array<{ data: { parts: Array<{ text?: string }> } }> }> = []
    return {
      created, appended,
      ports: {
        findAgentSessionByAutomationRef: async () => null,
        createAgentSession: async (input: { originRef?: string }) => {
          created.push(input.originRef ?? ''); return { id: 'session-1', agentId: 'zodiac-ox' }
        },
        appendAgentSessionMessages: async (input: { sessionId: string; messages: Array<{ data: { parts: Array<{ text?: string }> } }> }) => {
          appended.push(input); return {}
        }
      }
    }
  }

  it('① 事件解析不出 → failureCode=event-unresolved，并记一行具名日志；不开 part', async () => {
    const log = vi.fn()
    const part = partPorts()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => undefined, listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now,
      generator: { generate: vi.fn() } as never, log, partSessions: part.ports as never
    })
    expect(await service.request({ eventKey: 'US.NOT.A.THING.RELEASE.2026-M11', locale: 'zh-CN' }))
      .toEqual({ state: 'absent', failureCode: 'event-unresolved' })
    expect(log).toHaveBeenCalledWith('warn', 'MI_CALENDAR_INTERPRETATION_REQUEST_SKIPPED',
      expect.objectContaining({ eventKey: 'US.NOT.A.THING.RELEASE.2026-M11', locale: 'zh-CN',
        reason: 'event-unresolved' }))
    expect(part.created, '没跑模型就不开 part').toHaveLength(0)
  })

  it('② 可解析且真跑模型 → 开一条 part（manual-interpretation:<eventKey>@…）并留一条结束消息', async () => {
    const part = partPorts()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now,
      generator: { generate: vi.fn(async () => ({ state: 'ready' as const, text: '新稿', generatedAt: now,
        snapshotHash: 'h', evidenceScope: ['event'], cached: false })) } as never,
      partSessions: part.ports as never
    })
    const view = await service.request({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    expect(view.state).toBe('ready')
    expect(part.created).toHaveLength(1)
    expect(part.created[0]).toBe(`manual-interpretation:US.CPI.RELEASE.2026-M10@${now}`)
    // 2026-12-15：会话里至少两句——开工一句 + 结束一句（以前只有「本任务结束」，点开等于空的）。
    expect(part.appended).toHaveLength(2)
    const [start, end] = part.appended.map((entry) => entry.messages[0]!.data.parts[0]!.text ?? '')
    expect(start).toContain('开始生成')
    expect(start).toContain('读数')
    expect(end).toContain('本任务结束')
    expect(end).toContain('成功')
    expect(end).toContain('正文：新稿')
    expect(end).toContain('interpretation:US.CPI.RELEASE.2026-M10')
  })

  it('自动档（非手动）也开 part 且带正文：用户看的正是自动出的那批', async () => {
    const part = partPorts()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now,
      generator: { generate: vi.fn(async () => ({ state: 'ready' as const, text: '自动出的这一篇',
        generatedAt: now, snapshotHash: 'h', evidenceScope: ['event'], cached: false })) } as never,
      partSessions: part.ports as never
    })
    await service.backfill({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    expect(part.created).toHaveLength(1)
    expect(part.created[0]).toMatch(/^auto-interpretation:/u)
    expect(part.appended).toHaveLength(2)
    expect(part.appended[1]!.messages[0]!.data.parts[0]!.text).toContain('正文：自动出的这一篇')
  })

  it('模型失败 → 会话里是**人话原因**，不是内部码，且说可以重试', async () => {
    const part = partPorts()
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: [] } as never,
      database: undefined as never, now: () => now,
      generator: { generate: vi.fn(async () => ({ state: 'failed' as const, failureCode: 'timeout' })) } as never,
      partSessions: part.ports as never
    })
    await service.request({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' })
    const texts = part.appended.map((entry) => entry.messages[0]!.data.parts[0]!.text ?? '')
    const end = texts.at(-1)!
    expect(end).toContain('失败')
    expect(end).toContain('模型超时没有回答')
    expect(end).toContain('可以重试')
    expect(end, '不许把内部码写进给读者看的会话').not.toContain('timeout')
  })

  it('③ 只读（不在点击那一路）→ 不开 part；行不存在时带 row-absent', async () => {
    const part = partPorts()
    const database = new DatabaseSync(':memory:')
    migrateMacroCalendarSchema(database as never, (sql) => database.exec(sql))
    const service = createMacroCalendarInterpretationService({
      repository: { getEffectiveEventAsOf: () => revision(), listEffectiveMonthAsOf: [] } as never,
      database, now: () => now,
      generator: { generate: vi.fn() } as never, partSessions: part.ports as never
    })
    expect(service.read({ eventKey: 'US.CPI.RELEASE.2026-M10', locale: 'zh-CN' }))
      .toMatchObject({ state: 'absent', failureCode: 'row-absent' })
    expect(part.created).toHaveLength(0)
    database.close()
  })
})
