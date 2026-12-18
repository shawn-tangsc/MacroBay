import { installLegacyCalendarPorts } from '../../application/calendarPortBindings'
installLegacyCalendarPorts()
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetHallStreamLanguageForTests } from '../../workLogStreamLanguage'

import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import { createMacroCalendarSqlite } from '@capabilities/event-watch'
import { readCalendarDayNoteFetchStates, readCalendarDayNotes } from '@capabilities/event-watch'
import {
  createNarwhalHolidaysRuntime,
  narwhalHolidaysJobPolicy,
  registerNarwhalHolidaysJob
} from '@capabilities/event-watch'

const fixture = (name: string): unknown => JSON.parse(
  readFileSync(new URL(`../../../../../../capabilities/event-watch/macro-calendar/narwhal-holidays/fixtures/${name}`, import.meta.url), 'utf8')
)

function harness(options: Readonly<{
  now?: string
  apiKey?: string | undefined
  respond?: (url: string) => Readonly<{ status: number; body: unknown }>
}> = {}) {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  const calls: string[] = []
  const request = async (input: Readonly<{ url: string; headers: Readonly<Record<string, string>> }>) => {
    calls.push(input.url)
    if (options.respond !== undefined) return options.respond(input.url)
    if (input.url.includes('/holidays/USA/2026')) return { status: 200, body: fixture('usa-2026-holidays.json') }
    if (input.url.includes('/holidays/USA/2027')) return { status: 200, body: fixture('usa-2027-holidays.json') }
    if (input.url.includes('/exchanges/XNYS/closures?year=2026')) return { status: 200, body: fixture('xnys-2026-closures.json') }
    return { status: 200, body: { mic: 'XNYS', closures: [] } }
  }
  const runtime = createNarwhalHolidaysRuntime({
    database: storage.database,
    request,
    readApiKey: async () => ('apiKey' in options ? options.apiKey : 'test-key'),
    ...(options.now === undefined ? {} : { now: () => options.now! })
  })
  return { storage, runtime, calls }
}

describe('yearly closure refresh', () => {
  it('fetches both scopes once and writes the real fixtures', async () => {
    const run = harness({ now: '2026-11-25T11:05:00.000Z' })
    try {
      const outcome = await run.runtime.run()
      expect(outcome.state).toBe('refreshed')
      expect(outcome.requests).toBe(2)
      expect(run.calls).toHaveLength(2)
      // 每一次请求都带 Bearer：密钥不进日志，只进头。
      expect(outcome.notesWritten).toBe(23) // 11 联邦假日 + 12 休市/半日市
      const states = readCalendarDayNoteFetchStates(run.storage.database, 2026)
      expect(states.country.state).toBe('ok')
      expect(states.exchange.state).toBe('ok')
      expect(readCalendarDayNotes(run.storage.database, '2026-11').notes.map((note) => note.day)).toContain('2026-11-27')
    } finally { run.storage.close() }
  })

  it('asks for nothing once the year is fresh — a fresh table is 0 requests, not "not run"', async () => {
    const run = harness({ now: '2026-11-25T11:05:00.000Z' })
    try {
      await run.runtime.run()
      const second = await run.runtime.run()
      expect(second.requests).toBe(0)
      expect(second.state).toBe('unchanged')
      expect(second.skippedScopes).toBe(2)
      expect(run.calls).toHaveLength(2)
    } finally { run.storage.close() }
  })

  /**
   * **`ok` 不等于「拉全了」**：2026 那轮抓取在名字入表之前，12 行交易所休市 `holiday_name`
   * 全空而行标记是 `ok`。照 `ok` 跳过，这一年就永远补不上名字——老库必须自动再拉一次。
   *
   * 但**只补一次在启动那一轮**（`backfillNames: true`）：源本身可能有一行永远不给名字，
   * 日常作业按行数判会天天重拉、`unchanged` 再也不出现，而且每次尝试都会往
   * `mi_calendar_day_note_fetch` 插一行（主键含 `fetched_at`），表随天数长。
   */
  it('refetches a nameless year only on the startup backfill, never on the daily tick', async () => {
    const run = harness({ now: '2026-11-25T11:05:00.000Z' })
    try {
      await run.runtime.run()
      // 模拟老库：行还在、状态 ok，但名字是空的。
      run.storage.database.prepare(
        "update mi_calendar_day_notes set holiday_name = null where scope_kind = 'exchange' and scope_code = 'XNYS'"
      ).run()
      const stored = readCalendarDayNotes(run.storage.database, '2026-11').notes
      expect(stored.filter((entry) => entry.scopeKind === 'exchange').every((entry) => entry.holidayName === undefined)).toBe(true)

      // 日常作业不判名字：0 请求，「没变化就 0 请求」这条口径保住。
      const daily = await run.runtime.run()
      expect(daily.requests).toBe(0)
      expect(daily.state).toBe('unchanged')

      // 启动那一轮才补：拉一次、名字回来。
      const startup = await run.runtime.run({ backfillNames: true })
      expect(startup.requests).toBeGreaterThan(0)
      const repaired = readCalendarDayNotes(run.storage.database, '2026-11').notes
        .find((entry) => entry.day === '2026-11-27' && entry.noteKind === 'early-close')
      expect(repaired?.holidayName).toBe('Day after Thanksgiving')

      // 补完再启动：不再拉。
      const again = await run.runtime.run({ backfillNames: true })
      expect(again.requests).toBe(0)
    } finally { run.storage.close() }
  })

  it('preloads next year from December without touching a fresh current year', async () => {
    const run = harness({ now: '2026-12-02T00:00:00.000Z' })
    try {
      const outcome = await run.runtime.run()
      expect(outcome.years).toEqual([2026, 2027])
      expect(outcome.requests).toBe(4)
      expect(readCalendarDayNoteFetchStates(run.storage.database, 2027).country.state).toBe('ok')
    } finally { run.storage.close() }
  })

  it('keeps the old year readable when one scope fails, and says which one', async () => {
    const run = harness({
      now: '2026-11-25T11:05:00.000Z',
      respond: (url) => url.includes('/exchanges/')
        ? { status: 402, body: { detail: 'insufficient_credits' } }
        : { status: 200, body: fixture('usa-2026-holidays.json') }
    })
    try {
      const outcome = await run.runtime.run()
      expect(outcome.state).toBe('partial')
      expect(outcome.failures).toEqual([{ year: 2026, scope: 'exchange', failureCode: 'http-402' }])
      // 假日的行照写；交易所那一年退回「读不到」，旧的休市行一条没删。
      expect(readCalendarDayNoteFetchStates(run.storage.database, 2026)).toMatchObject({
        country: { state: 'ok' }, exchange: { state: 'failed', failureCode: 'http-402' }
      })
      const notes = readCalendarDayNotes(run.storage.database, '2026-11').notes
      expect(notes.every((note) => note.scopeKind === 'country')).toBe(true)
    } finally { run.storage.close() }
  })

  it('records a shape the parser cannot trust, and a transport failure, without throwing', async () => {
    const broken = harness({
      now: '2026-11-25T11:05:00.000Z',
      respond: () => ({ status: 200, body: { unexpected: true } })
    })
    try {
      const outcome = await broken.runtime.run()
      expect(outcome.state).toBe('failed')
      expect(outcome.failures.map((failure) => failure.failureCode)).toEqual(['shape-invalid', 'shape-invalid'])
    } finally { broken.storage.close() }

    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    try {
      const runtime = createNarwhalHolidaysRuntime({
        database: storage.database,
        request: async () => { throw new Error('offline') },
        readApiKey: async () => 'test-key',
        now: () => '2026-11-25T11:05:00.000Z'
      })
      const outcome = await runtime.run()
      expect(outcome.state).toBe('failed')
      expect(outcome.failures.map((failure) => failure.failureCode)).toEqual(['network', 'network'])
    } finally { storage.close() }
  })

  it('writes a failed row instead of a request when the key is missing', async () => {
    const run = harness({ now: '2026-11-25T11:05:00.000Z', apiKey: undefined })
    try {
      const outcome = await run.runtime.run()
      expect(outcome.state).toBe('skipped')
      expect(outcome.reason).toBe('credential-missing')
      expect(outcome.requests).toBe(0)
      expect(run.calls).toHaveLength(0)
      expect(readCalendarDayNoteFetchStates(run.storage.database, 2026)).toMatchObject({
        country: { state: 'failed', failureCode: 'credential-missing' },
        exchange: { state: 'failed', failureCode: 'credential-missing' }
      })
    } finally { run.storage.close() }
  })
})

describe('job registration', () => {
  function jobRuntime() {
    const handlers = new Map<string, unknown>()
    const schedules = new Map<string, unknown>()
    return {
      handlers, schedules,
      runtime: {
        registerHandler: (id: string, handler: unknown) => { handlers.set(id, handler) },
        setSchedule: (definition: { id: string }) => { schedules.set(definition.id, definition) },
        removeSchedule: (id: string) => { schedules.delete(id) }
      }
    }
  }
  const base = () => {
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    return storage
  }

  it('registers one handler and one definition while the source is on, and removes it when off', async () => {
    const job = jobRuntime()
    const storage = base()
    try {
      let enabled = true
      const registration = registerNarwhalHolidaysJob(job.runtime as never, {
        database: storage.database,
        request: async () => ({ status: 200, body: { mic: 'XNYS', closures: [] } }),
        readApiKey: async () => 'test-key',
        isSourceEnabled: async () => enabled
      })
      expect(await registration.syncSchedule()).toBe(true)
      expect(job.handlers.has(narwhalHolidaysJobPolicy.handlerId)).toBe(true)
      expect(job.schedules.has(narwhalHolidaysJobPolicy.definitionId)).toBe(true)
      // 关掉：撤期，但 handler 仍在（再打开不需要重新注册）。
      enabled = false
      expect(await registration.syncSchedule()).toBe(false)
      expect(job.schedules.has(narwhalHolidaysJobPolicy.definitionId)).toBe(false)
      expect(job.handlers.has(narwhalHolidaysJobPolicy.handlerId)).toBe(true)
    } finally { storage.close() }
  })
})

describe('zsh 流水：Narwhal 休市日历每轮一行', () => {
  function streamRegistration(options: Readonly<{ apiKey?: string }> = {}) {
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    const jobRuntime = { registerHandler: () => undefined, setSchedule: () => undefined, removeSchedule: () => undefined }
    const registration = registerNarwhalHolidaysJob(jobRuntime as never, {
      database: storage.database,
      request: async (input) => {
        if (input.url.includes('/holidays/USA/2026')) return { status: 200, body: fixture('usa-2026-holidays.json') }
        if (input.url.includes('/exchanges/XNYS/closures?year=2026')) return { status: 200, body: fixture('xnys-2026-closures.json') }
        return { status: 200, body: { mic: 'XNYS', closures: [] } }
      },
      readApiKey: async () => ('apiKey' in options ? options.apiKey : 'test-key'),
      now: () => '2026-11-25T11:05:00.000Z',
      isSourceEnabled: async () => true
    })
    return { storage, registration }
  }

  it('完成带新增条数；缺凭据写跳过原因，不静默', async () => {
    resetHallStreamForTests()
    resetHallStreamLanguageForTests()
    const ok = streamRegistration()
    try {
      await ok.registration.run()
      expect(readHallLines().map((line) => line.text)).toEqual([
        '丑牛 · 定时采集 · Narwhal 休市日历 · 完成 · 新增 23 条'
      ])
    } finally { ok.storage.close() }

    resetHallStreamForTests()
    const missing = streamRegistration({ apiKey: undefined })
    try {
      await missing.registration.run()
      expect(readHallLines()[0]?.text).toBe('丑牛 · 定时采集 · Narwhal 休市日历 · 已跳过 · 还没有配置 API Key')
      expect(readHallLines()[0]?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    } finally { missing.storage.close() }
  })
})
