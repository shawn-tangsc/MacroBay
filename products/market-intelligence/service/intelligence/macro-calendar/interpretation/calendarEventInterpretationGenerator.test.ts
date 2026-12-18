import { DatabaseSync } from 'node:sqlite'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { buildCalendarInterpretationEnvelope } from './calendarEventInterpretationEnvelope'
import {
  createCalendarInterpretationGenerator, interpretationOutputTextOf, probeOutputShape
} from './calendarEventInterpretationGenerator'
import { calendarInterpretationDataKey } from './calendarEventInterpretationPolicy'
import { readCalendarInterpretation } from './calendarEventInterpretationStore'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'

/**
 * 生成路径（R36 #34 第二半）：什么时候调模型、什么时候不调、失败落什么。
 *
 * 判据全是「调用了几次模型」和「库里写了什么」，不看返回文案的措辞——措辞是模型的事。
 */
const now = '2026-11-13T14:00:00.000Z'

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  migrateMacroCalendarSchema(db as never, (sql) => db.exec(sql))
  return db
}

const facts = {
  eventKey: 'US.CPI.RELEASE.2026-M10', title: '美国 10 月 CPI 年率', country: 'US', importance: 'high' as const,
  periodKey: '2026-M10', scheduledDate: '2026-11-13', actual: '3.2%', previous: '3.0%', consensus: '3.1%', source: 'BLS'
}
const values = { actual: '3.2%', consensus: '3.1%', previous: '3.0%' }
const GOOD_TEXT = '美国 10 月 CPI 年率 3.2%，高于预期的 3.1%，也高于前值 3.0%。通胀仍有粘性，下一步看核心分项。'

/** 默认「模型」：只复述信封里的值——用来证明同一份数据第二次不再调它。 */
function echoEnvelope(request: { messages: readonly { role: string; content: string }[] }): string {
  const envelope = JSON.parse(request.messages[1]!.content) as {
    event: { title: string; period: string }
    values: { actual?: string; previous?: string; consensus?: string }
  }
  return `${envelope.event.title}：实际值 ${envelope.values.actual ?? '未给出'}，预期 ${envelope.values.consensus ?? '未给出'}，前值 ${envelope.values.previous ?? '未给出'}。下一期继续看同一分项的方向。`
}

function harness(invokeImpl: (request: { taskId: string; messages: readonly { role: string; content: string }[] }) => Promise<unknown>,
  count?: (line: { eventKey: string; family: string; importance: string; state: string; attempted: boolean }) => void,
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void) {
  let calls = 0
  const db = database()
  const generator = createCalendarInterpretationGenerator({
    database: db,
    now: () => now,
    ...(count === undefined ? {} : { count }),
    ...(log === undefined ? {} : { log }),
    invoke: async (request) => {
      calls += 1
      return await invokeImpl(request) as never
    }
  })
  const generate = (overrides: Partial<Parameters<typeof generator.generate>[0]> = {}) => generator.generate({
    eventKey: facts.eventKey, family: 'CPI', importance: 'high', locale: 'zh-CN', values,
    buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }),
    trigger: 'request', ...overrides
  })
  return { db, generate, calls: () => calls }
}

const ok = (text: string) => async () => ({
  ok: true as const, output: { text }, providerId: 'p', modelId: 'm',
  trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 }
})

/**
 * 正文里的发布时刻（用户 2026-12-09「12:00 UTC / 14:45 UTC」那种错的根）：
 * 时刻只能引 `scheduled-at`。**对不上不拦稿、只记录**——AGENTS「Never Gate AI Output Behind A Rule」
 * 无例外；记录要能回答「哪一句、写的什么、正确是什么」，模型下次才改得动。
 */
it('正文写错发布时刻：正文照发 + 记录里有句子/写的时刻/正确时刻', async () => {
  const logged: string[] = []
  const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
  try {
    const withTime = { ...facts, scheduledAt: '2026-11-13T13:30:00.000Z' }
    const h = harness(ok('美国 10 月 CPI 于 12:00 UTC 发布，年率 3.2%，高于预期的 3.1%。'))
    const result = await h.generate({
      buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: withTime, history: [] })
    })
    expect(result.state).toBe('ready')
    expect(result.state === 'ready' && result.text).toContain('12:00 UTC')
    const record = logged.find(line => line.includes('CALENDAR_INTERPRETATION_TIME_MISMATCH')) ?? ''
    expect(record).toContain('12:00')
    expect(record).toContain('13:30')          // scheduled-at
    expect(record).toContain('sentence')
  } finally { spy.mockRestore() }
})

it('正文写对时刻：一条记录都没有', async () => {
  const logged: string[] = []
  const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
  try {
    const withTime = { ...facts, scheduledAt: '2026-11-13T13:30:00.000Z' }
    const h = harness(ok('美国 10 月 CPI 于 13:30 UTC 发布，年率 3.2%，高于预期的 3.1%。'))
    await h.generate({ buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: withTime, history: [] }) })
    expect(logged.some(line => line.includes('CALENDAR_INTERPRETATION_TIME_MISMATCH'))).toBe(false)
  } finally { spy.mockRestore() }
})

describe('calendarEventInterpretation: 生成与复用', () => {
  let h: ReturnType<typeof harness>
  beforeEach(() => { h = harness(async (request) => ({
    ok: true as const, output: { text: echoEnvelope(request) }, providerId: 'p', modelId: 'm',
    trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 }
  })) })

  it('高档生成一次并落库；同一份数据再要一次不重新调模型', async () => {
    const first = await h.generate()
    expect(first.state).toBe('ready')
    expect(h.calls()).toBe(1)
    const second = await h.generate()
    expect(second).toMatchObject({ state: 'ready', cached: true })
    expect(h.calls()).toBe(1)
  })

  it('中档点开也生成一次并落库（第二次仍不调模型）', async () => {
    expect((await h.generate({ importance: 'medium' })).state).toBe('ready')
    expect((await h.generate({ importance: 'medium' })).state).toBe('ready')
    expect(h.calls()).toBe(1)
  })

  it('低档与未分级：不生成、不落行、不调模型（这条红了就是预算被绕过）', async () => {
    expect(await h.generate({ importance: 'low' })).toEqual({ state: 'not-applicable' })
    expect(await h.generate({ importance: undefined })).toEqual({ state: 'not-applicable' })
    expect(h.calls()).toBe(0)
    expect(readCalendarInterpretation(h.db, { eventKey: facts.eventKey, dataKey: 'anything', locale: 'zh-CN' })).toBeUndefined()
  })

  it('数据变了就是另一份数据：重新生成，旧行留着作审计', async () => {
    await h.generate()
    const changed = await h.generate({ values: { actual: '3.4%', consensus: '3.1%', previous: '3.0%' },
      buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: { ...facts, actual: '3.4%' }, history: [] }) })
    expect(changed.state).toBe('ready')
    expect(h.calls()).toBe(2)
  })

  it('中文与英文各一份行：语言变了重新生成，不把中文端给英文读者', async () => {
    await h.generate({ locale: 'zh-CN' })
    await h.generate({ locale: 'en-US' })
    expect(h.calls()).toBe(2)
  })
})

describe('calendarEventInterpretation: 失败与重试', () => {
  it('模型失败：落失败标记；自动路径不重试，读者要求重试才再调一次', async () => {
    let calls = 0
    const h = harness(async () => {
      calls += 1
      return { ok: false as const, errorCode: 'timeout', trace: { taskId: 't', durationMs: 1 } }
    })
    expect(await h.generate()).toEqual({ state: 'failed', failureCode: 'timeout' })
    expect(calls).toBe(1)
    // 高档的后台补生成（auto）碰到失败就停：不然每个周期都会重烧一次。
    expect(await h.generate({ trigger: 'auto' })).toEqual({ state: 'failed', failureCode: 'timeout' })
    expect(calls).toBe(1)
    // 读者点重试：再试一次。
    expect(await h.generate({ trigger: 'request' })).toEqual({ state: 'failed', failureCode: 'timeout' })
    expect(calls).toBe(2)
  })

  /**
   * **「没试」不许记成「又失败了一次」**（2026-12-10 真机）：PCE 那两条今天 00:01Z 真调过模型、
   * 供应商 503 失败（`provider-error`）。之后每 10 分钟的后台补生成都会拿到这条缓存失败，
   * 以前照样记一行 `state: failed`——运维看到「有失败、没有运行」，以为调度根本没跑。
   * 现在用量行带 `attempted`：真调过 ≡ true，命中缓存 ≡ false。
   */
  it('用量行区分「真调过」与「命中缓存」：同日失败短接时 attempted=false 且没有新调用', async () => {
    const usage: Array<{ eventKey: string; state: string; attempted: boolean }> = []
    let calls = 0
    const h = harness(async () => {
      calls += 1
      return { ok: false as const, errorCode: 'provider-error', trace: { taskId: 't', durationMs: 1 } }
    }, (line) => usage.push(line))
    await h.generate({ trigger: 'auto' })
    expect(calls).toBe(1)
    expect(usage.at(-1)).toMatchObject({ state: 'failed', attempted: true })
    // 同一天再来一次：没有调用，账上记成「没试」。
    await h.generate({ trigger: 'auto' })
    expect(calls).toBe(1)
    expect(usage.at(-1)).toMatchObject({ state: 'failed', attempted: false })
    // 读者点重试：真的又调了一次。
    await h.generate({ trigger: 'request' })
    expect(calls).toBe(2)
    expect(usage.at(-1)).toMatchObject({ state: 'failed', attempted: true })
  })

  it('输出引用了信封外的数字：**照发**，只记一行可查的标记（内容不拦稿）', async () => {
    const logged: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    try {
      const h = harness(ok('CPI 年率 3.2%，折年率 4.4%，明显偏高。'))
      const result = await h.generate()
      expect(result.state).toBe('ready')
      // 读者的原文一字不改；对不上的事实只落在日志里。
      expect(result.state === 'ready' && result.text).toBe('CPI 年率 3.2%，折年率 4.4%，明显偏高。')
      expect(logged.some(line => line.includes('CALENDAR_INTERPRETATION_UNMATCHED_NUMBERS'))).toBe(true)
    } finally { spy.mockRestore() }
  })

  it('落库的是 ready + 原文：对不上的数不会让这一条消失', async () => {
    const h = harness(ok('CPI 年率 3.2%，折年率 4.4%，明显偏高。'))
    await h.generate()
    const row = readCalendarInterpretation(h.db, {
      eventKey: facts.eventKey,
      dataKey: (await import('./calendarEventInterpretationPolicy')).calendarInterpretationDataKey(values),
      locale: 'zh-CN'
    })
    expect(row?.state).toBe('ready')
    expect(row?.text).toBe('CPI 年率 3.2%，折年率 4.4%，明显偏高。')
  })

  it('输出太短：照发 + 记长度标记（长度不是内容判定）', async () => {
    const logged: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    try {
      const h = harness(ok('3.2%'))
      expect((await h.generate()).state).toBe('ready')
      expect(logged.some(line => line.includes('CALENDAR_INTERPRETATION_LENGTH_OUTSIDE_RANGE'))).toBe(true)
    } finally { spy.mockRestore() }
  })

  it('空回答才算形状失败（没有东西可发）', async () => {
    const h = harness(ok('   '))
    expect(await h.generate()).toEqual({ state: 'failed', failureCode: 'invalid-output' })
  })

  it('模型没就绪：model-unavailable（不是 provider-error，读者的下一步不一样）', async () => {
    const h = harness(async () => ({ ok: false as const, errorCode: 'missing-api-key', trace: { taskId: 't', durationMs: 1 } }))
    expect(await h.generate()).toEqual({ state: 'failed', failureCode: 'model-unavailable' })
  })
})
describe('calendarEventInterpretation: 模型没就绪不再每 10 分钟真调一次', () => {
  /**
   * 2026-12-10 真机：`model-unavailable` 那一档以前**不落库**（怕钉死一条解读），于是后台补生成
   * 每 10 分钟重看同一批，每次都当成第一次——12:18–13:28 那十几次真调用全是同一个「没就绪」。
   * 现在这一档也落一行失败：当天不再重复真调，读者点重试照旧绕过，模型修好后下一次成功会覆盖它。
   */
  it('第一次真调并落一行 model-unavailable；同一事件当天再来不调模型', async () => {
    let calls = 0
    const h = harness(async () => {
      calls += 1
      return { ok: false as const, errorCode: 'model-not-ready', trace: { taskId: 't', durationMs: 1 } }
    })
    expect(await h.generate({ trigger: 'auto' })).toEqual({ state: 'failed', failureCode: 'model-unavailable' })
    expect(calls).toBe(1)
    const row = readCalendarInterpretation(h.db, {
      eventKey: facts.eventKey, dataKey: calendarInterpretationDataKey(values), locale: 'zh-CN' })
    expect(row).toMatchObject({ state: 'failed', failureCode: 'model-unavailable' })
    // 同一事件再补一次（后台每 10 分钟这一拍）：不调模型。
    expect(await h.generate({ trigger: 'auto' })).toEqual({ state: 'failed', failureCode: 'model-unavailable' })
    expect(calls).toBe(1)
    // 读者点重试：仍然真调一次（配置刚修好时这条是出口）。
    expect(await h.generate({ trigger: 'request' })).toEqual({ state: 'failed', failureCode: 'model-unavailable' })
    expect(calls).toBe(2)
  })

  /**
   * **数据指纹一变就不算「同一天」了吗**——不。指纹变了（值多一位精度、前值换了写法）就查不到
   * 旧失败行，于是同一事件每 10 分钟真调一次；真机 12:18–13:28 那十几批正是指纹漂移。
   * 收口按**事件 × UTC 日**：今天这条事件失败过，自动路径就不再真调。
   */
  it('数据指纹变了也不当天重复真调（按事件 × UTC 日收口）', async () => {
    let calls = 0
    const h = harness(async () => {
      calls += 1
      return { ok: false as const, errorCode: 'model-not-ready', trace: { taskId: 't', durationMs: 1 } }
    })
    await h.generate({ trigger: 'auto' })
    expect(calls).toBe(1)
    // 值多了一位精度 → data_key 变；旧失败行按指纹查不到，但「今天已失败」这条还在。
    await h.generate({ trigger: 'auto', values: { actual: '3.20%', consensus: '3.1%', previous: '3.0%' },
      buildEnvelope: () => buildCalendarInterpretationEnvelope({
        event: { ...facts, actual: '3.20%' }, history: [] }) })
    expect(calls).toBe(1)
  })

  it('失败也留证据：用量行带 upstreamCode 与 provider/model（拿到才有）', async () => {
    const usage: Array<Record<string, unknown>> = []
    const h = harness(async () => ({
      ok: false as const, errorCode: 'http-401', httpStatus: 401,
      trace: { taskId: 't', providerId: 'silicon', modelId: 'deepseek-ai/DeepSeek-V3.2', durationMs: 1 }
    }), (line) => usage.push(line))
    await h.generate({ trigger: 'auto' })
    expect(usage.at(-1)).toMatchObject({
      state: 'failed', attempted: true, failureCode: 'provider-error',
      upstreamCode: 'http-401', providerId: 'silicon', modelId: 'deepseek-ai/DeepSeek-V3.2', httpStatus: 401
    })
    // 失败行也记下「谁失败的」：model_ref 与成功行同一列。
    const row = readCalendarInterpretation(h.db, {
      eventKey: facts.eventKey, dataKey: calendarInterpretationDataKey(values), locale: 'zh-CN' })
    expect(row).toMatchObject({ state: 'failed', modelRef: 'silicon/deepseek-ai/DeepSeek-V3.2' })
  })
})

describe('calendarEventInterpretation: 成本护栏（产品 2026-11-25）', () => {
  it('同一事件单飞：并发两次只调一次模型，两次都拿到同一段', async () => {
    let calls = 0
    let release: (() => void) | undefined
    const h = harness(async (request) => {
      calls += 1
      // 第一次卡住，让第二个请求真的落在「在飞」窗口里。
      await new Promise<void>((resolve) => { release = resolve })
      return { ok: true as const, output: { text: echoEnvelope(request) }, providerId: 'p', modelId: 'm', trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 } }
    })
    const first = h.generate()
    const second = h.generate()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toBe(1)
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(a.state).toBe('ready')
    expect(b.state).toBe('ready')
    expect(calls).toBe(1)
  })

  it('计数按「族 + 档」报一次：只记，不拦', async () => {
    const counted: Array<{ family: string; importance: string; state: string }> = []
    const db = database()
    const generator = createCalendarInterpretationGenerator({
      database: db, now: () => now,
      count: (line) => { counted.push({ family: line.family, importance: line.importance, state: line.state }) },
      invoke: async (request) => ({ ok: true as const, output: { text: echoEnvelope(request) }, providerId: 'p', modelId: 'm', trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 } })
    })
    await generator.generate({
      eventKey: facts.eventKey, family: 'CPI', importance: 'high', locale: 'zh-CN', values,
      buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }), trigger: 'request'
    })
    expect(counted).toEqual([{ family: 'CPI', importance: 'high', state: 'ready' }])
  })

describe('一次供应商抖动不该把解读永久钉死（Chief 2026-11-29）', () => {
  /** 可拨的时钟：失败行按 generated_at 的 UTC 日判「今天试过没有」。 */
  function retryHarness(invokeImpl: () => Promise<unknown>) {
    let clock = '2026-11-13T14:00:00.000Z'
    let calls = 0
    const db = database()
    const generator = createCalendarInterpretationGenerator({
      database: db, now: () => clock,
      invoke: async () => { calls += 1; return await invokeImpl() as never }
    })
    const run = (trigger: 'auto' | 'request') => generator.generate({
      eventKey: facts.eventKey, family: 'CPI', importance: 'high', locale: 'zh-CN', values,
      buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }), trigger
    })
    return { db, run, calls: () => calls, setClock: (next: string) => { clock = next } }
  }
  const providerDown = async () => ({ ok: false as const, errorCode: 'provider-error' })

  it('同一天不重试；换到第二天才允许再试一次，成功即覆成 ready', async () => {
    let healthy = false
    const harness = retryHarness(async () => healthy
      ? { ok: true as const, output: { text: GOOD_TEXT }, providerId: 'p', modelId: 'm',
        trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 } }
      : await providerDown())
    expect((await harness.run('auto')).state).toBe('failed')
    expect(harness.calls()).toBe(1)
    // 同一天第二次（作业十分钟一轮）不再花调用。
    await harness.run('auto')
    expect(harness.calls()).toBe(1)
    // 第二天：允许重试一次，模型好了就覆成 ready。
    healthy = true
    harness.setClock('2026-11-14T09:00:00.000Z')
    expect((await harness.run('auto')).state).toBe('ready')
    expect(harness.calls()).toBe(2)
    const stored = readCalendarInterpretation(harness.db, {
      eventKey: facts.eventKey, dataKey: calendarInterpretationDataKey(values), locale: 'zh-CN' })
    expect(stored?.state).toBe('ready')
  })

  it('第二天重试又失败：generated_at 推到今天，当天不再试', async () => {
    const harness = retryHarness(providerDown)
    await harness.run('auto')
    harness.setClock('2026-11-14T09:00:00.000Z')
    await harness.run('auto')
    expect(harness.calls()).toBe(2)
    await harness.run('auto')
    expect(harness.calls()).toBe(2)
  })
})
})

/**
 * invalid-output 必须可定性（2026-12-11 真机：三条 USAGE 全 invalid-output，正文取不到，
 * 现场没有任何线索）。取不到正文时打一行，带 eventKey 与返回形状/长度/前 200 字。
 */
describe('取不到正文：一行日志说清形状', () => {
  it('正文为空 → 走装配注入的日志口（app.log 那条路）打 EMPTY_OUTPUT，带 eventKey 与 provider/model', async () => {
    const logged: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = []
    const h = harness(ok('   '), undefined, (level, event, fields) => { logged.push({ level, event, fields }) })
    const result = await h.generate()
    expect(result).toMatchObject({ state: 'failed', failureCode: 'invalid-output' })
    const line = logged.find((entry) => entry.event === 'MI_CALENDAR_INTERPRETATION_EMPTY_OUTPUT')
    expect(line).toBeDefined()
    expect(line!.level).toBe('warn')
    expect(line!.fields).toMatchObject({ eventKey: facts.eventKey, kind: 'no-output-returned', providerId: 'p', modelId: 'm' })
  })

  it('正文为空 → MI_CALENDAR_INTERPRETATION_EMPTY_OUTPUT 带 eventKey；库落 invalid-output', async () => {
    const logged: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => { logged.push(String(line)) })
    try {
      const h = harness(ok('   '))
      const result = await h.generate()
      expect(result).toMatchObject({ state: 'failed', failureCode: 'invalid-output' })
      const record = logged.find(line => line.includes('MI_CALENDAR_INTERPRETATION_EMPTY_OUTPUT')) ?? ''
      expect(record).toContain(facts.eventKey)
      expect(record).toContain('no-output-returned')
    } finally { spy.mockRestore() }
  })

  it('正文提取认多种形状（纯文本/text/content/message/choices/output_text/answer），取不到才回空串', () => {
    expect(interpretationOutputTextOf('  正文  ')).toBe('正文')
    expect(interpretationOutputTextOf({ text: '正文' })).toBe('正文')
    expect(interpretationOutputTextOf({ content: '正文' })).toBe('正文')
    expect(interpretationOutputTextOf({ message: { content: '正文' } })).toBe('正文')
    expect(interpretationOutputTextOf({ choices: [{ message: { content: '正文' } }] })).toBe('正文')
    expect(interpretationOutputTextOf({ output_text: '正文' })).toBe('正文')
    // 2026-12-11 真机：两条 CPI 答对了，正文在 answer 里，解析器不认这个键 → 判成 invalid-output。
    expect(interpretationOutputTextOf({ answer: '正文' })).toBe('正文')
    // 键名未知、但只有一个非空字符串：它只能是正文本身（数字、布尔等旁支不干扰）。
    expect(interpretationOutputTextOf({ 未知键: '正文' })).toBe('正文')
    expect(interpretationOutputTextOf({ 未知键: '正文', confidence: 0.8 })).toBe('正文')
    // 两个以上字符串就不取：哪一串是正文没有事实依据，乱选等于替模型编一段。
    expect(interpretationOutputTextOf({ a: '正文', b: '另一个' })).toBe('')
    expect(interpretationOutputTextOf({ 未知键: '   ' })).toBe('')
    expect(interpretationOutputTextOf(null)).toBe('')
    // 探针：形状/键/长度/前 200 字（不落整段）。
    const probe = probeOutputShape({ content: 'x'.repeat(500), other: 1 })
    expect(probe).toMatchObject({ kind: 'object', keys: ['content', 'other'], length: expect.any(Number) })
    expect(probe.preview.length).toBeLessThanOrEqual(200)
  })
})

/**
 * **手动重生成**（用户 2026-12-13）：已出稿的行也要能再生成一遍。
 * 判据：真调一次模型 → 写新一版（generation +1）→ 旧稿仍可查；失败不许把旧 ready 弄没。
 */
describe('重生成：真跑一次、写新版本、旧稿保留', () => {
  it('① 已 ready + regenerate → 模型真调一次、库里两版、最新是第二版', async () => {
    const { db, generate, calls } = (() => {
      let count = 0
      const database1 = database()
      const generator = createCalendarInterpretationGenerator({
        database: database1, now: () => now,
        invoke: async () => { count += 1; return { ok: true as const, output: { text: GOOD_TEXT }, providerId: 'p', modelId: 'm',
          trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 } } as never }
      })
      return { db: database1, calls: () => count, generate: (overrides: Record<string, unknown> = {}) =>
        generator.generate({ eventKey: facts.eventKey, family: 'CPI', importance: 'high', locale: 'zh-CN',
          values, buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }),
          trigger: 'request', ...overrides } as never) }
    })()
    // 第一版（自动出稿）。
    const first = await generate({ generation: 1 })
    expect(first.state).toBe('ready')
    const rowsAfterFirst = db.prepare('select generation from mi_macro_calendar_event_interpretation order by generation').all()
    expect(rowsAfterFirst).toEqual([{ generation: 1 }])

    // 第二版：用户手动重生成 —— 必须真调模型（不许返回缓存）。
    const second = await generate({ regenerate: true, generation: 2 })
    expect(calls(), '重生成要真调模型').toBe(2)
    expect(second.state).toBe('ready')
    const dataKey = calendarInterpretationDataKey(values)
    const rows = db.prepare(`select generation, state from mi_macro_calendar_event_interpretation
      where event_key = ? and data_key = ? and locale = 'zh-CN' order by generation`)
      .all(facts.eventKey, dataKey) as Array<{ generation: number; state: string }>
    expect(rows, '旧版仍在，新版另起一行').toEqual([
      { generation: 1, state: 'ready' }, { generation: 2, state: 'ready' }])
    expect(readCalendarInterpretation(db, { eventKey: facts.eventKey, dataKey, locale: 'zh-CN' })?.generation)
      .toBe(2)
    db.close()
  })

  it('④ 重生成失败 → 不写新行，旧 ready 仍是可读的最新一版', async () => {
    let fail = false
    const db = database()
    let count = 0
    const generator = createCalendarInterpretationGenerator({
      database: db, now: () => now,
      invoke: async () => {
        count += 1
        if (fail) return { ok: false as const, errorCode: 'provider-error' } as never
        return { ok: true as const, output: { text: GOOD_TEXT }, providerId: 'p', modelId: 'm',
          trace: { taskId: 't', providerId: 'p', modelId: 'm', durationMs: 1 } } as never
      }
    })
    const run = (overrides: Record<string, unknown> = {}) => generator.generate({
      eventKey: facts.eventKey, family: 'CPI', importance: 'high', locale: 'zh-CN', values,
      buildEnvelope: () => buildCalendarInterpretationEnvelope({ event: facts, history: [] }),
      trigger: 'request', ...overrides } as never)
    await run({ generation: 1 })
    fail = true
    const failed = await run({ regenerate: true, generation: 2 })
    expect(failed.state).toBe('failed')
    expect(count).toBe(2)
    const dataKey = calendarInterpretationDataKey(values)
    const rows = db.prepare(`select generation, state from mi_macro_calendar_event_interpretation
      where event_key = ? and data_key = ? and locale = 'zh-CN' order by generation`)
      .all(facts.eventKey, dataKey) as Array<{ generation: number; state: string }>
    expect(rows, '失败不许写新版本、不许盖旧稿').toEqual([{ generation: 1, state: 'ready' }])
    expect(readCalendarInterpretation(db, { eventKey: facts.eventKey, dataKey, locale: 'zh-CN' })?.text)
      .toBeTruthy()
    db.close()
  })
})

/**
 * **任务消息只放任务 + 冻结读数 + 交付形状**（用户 2026-12-15：解读改走 DSH 丑牛）。
 *
 * 从前这里写死了「2 到 3 句、第 (3) 点写 what to watch next、只引 scheduled time」——
 * 那等于用产品侧一套写法压住每只 bot 自己的 skill。这一条钉住它真的删了：
 * 红证是把 `calendarInterpretationTaskMessages` 换回旧的三句，第二例立刻红
 * （第一条消息里又出现 `what to watch next`）。
 */
describe('calendarEventInterpretation: 任务消息的形状', () => {
  it('两条消息：第一条是任务与交付形状，第二条是纯 JSON 信封', async () => {
    let seen: readonly { role: string; content: string }[] = []
    const h = harness(async (request) => {
      seen = request.messages
      return await ok('美国 10 月 CPI 年率 3.2%，高于预期的 3.1%。')()
    })
    await h.generate()
    expect(seen).toHaveLength(2)
    expect(seen[0]!.role).toBe('user')
    // 任务：点名哪条发布（事件名 · 期次）
    expect(seen[0]!.content).toContain(facts.title)
    expect(seen[0]!.content).toContain('2026-M10')
    // 交付形状：纯文本 + 语言
    expect(seen[0]!.content).toContain('纯文本')
    expect(seen[0]!.content).toContain('简体中文')
    // 第二条是纯 JSON：拿到的就是信封本身，不掺一句话
    const envelope = JSON.parse(seen[1]!.content) as {
      event: { title: string; period: string }; values: { actual?: string }
    }
    expect(envelope.event.title).toBe(facts.title)
    expect(envelope.event.period).toBe('2026-M10')
    expect(envelope.values.actual).toBe('3.2%')
  })

  it('旧的三句写死要求不许再回来（含 what to watch next）', async () => {
    let seen: readonly { role: string; content: string }[] = []
    const h = harness(async (request) => {
      seen = request.messages
      return await ok('美国 10 月 CPI 年率 3.2%。')()
    })
    await h.generate()
    const all = seen.map((message) => message.content).join('\n')
    expect(all).not.toContain('what to watch next')
    expect(all).not.toContain('2 to 3 sentences')
    // 不写人设：没有 system 角色那一段（人设归 bot 的 SKILL.md）。
    expect(seen.every((message) => message.role === 'user')).toBe(true)
  })

  it('调用点的具名明细码进用量行（detailCode），不并进读者面那一档', async () => {
    const lines: Array<Record<string, unknown>> = []
    const h = harness(
      async () => ({
        ok: false as const, errorCode: 'provider-error' as const, failureDetailCode: 'dsh-run-failed',
        trace: { taskId: 't', durationMs: 1 }
      }),
      (line) => { lines.push(line as unknown as Record<string, unknown>) }
    )
    const result = await h.generate()
    expect(result).toMatchObject({ state: 'failed', failureCode: 'provider-error' })
    expect(lines.find((line) => line.failureCode !== undefined)).toMatchObject({
      failureCode: 'provider-error', upstreamCode: 'provider-error', detailCode: 'dsh-run-failed'
    })
  })
})
