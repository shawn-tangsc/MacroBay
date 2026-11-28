import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { createRawRecordStore } from '../../application/rawRecordStore'
import { createSourceRequestGovernanceQueue } from '../../application/sourceRequestGovernance'
import { createMacroCalendarEvidenceArchive } from '../macroCalendarEvidenceArchive'
import { createMacroCalendarSqlite } from '../macroCalendarSqlite'

/**
 * **接线守卫**（架构师 2026-11-28，R1）。
 *
 * 值身份读口只在 composition 里注入一行（`createStoredManualCalendar` → 查询服务）。删掉那一行，
 * 别处 334 例照样全绿、真机上铅笔又回到 6%——所以这里走**真实 composition**：真库文件、真迁移、
 * 真查询，页里那条 0xrouter 行必须从台账拿到身份。
 */
const disposals: (() => void)[] = []
afterEach(() => { disposals.splice(0).reverse().forEach(dispose => dispose()) })
const scope = { month: '2026-09', locale: 'zh' } as const
const time = '2026-09-10T01:00:00.000Z'

it('hands a page row its value identity through the live composition', async () => {
  expect(existsSync(new URL('./zeroXRouterCalendarManualRuntime.ts', import.meta.url))).toBe(true)
  const { createStoredManualCalendar, createZeroXRouterCalendarManualRuntime } = await import('./zeroXRouterCalendarManualRuntime')
  const { createMacroCalendarEvidenceStore } = await import('../macroCalendarEvidenceStore')
  const directory = mkdtempSync(join(tmpdir(), 'mc-wiring-'))
  const storage = createMacroCalendarSqlite(join(directory, 'calendar.sqlite'))
  const rawRecords = createRawRecordStore()
  const archive = createMacroCalendarEvidenceArchive({ rawRecords, archiveDirectory: join(directory, 'evidence') })
  const queue = createSourceRequestGovernanceQueue({ now: () => Date.parse(time) })
  let sequence = 0
  const requestJsonBody = vi.fn(async () => {
    const body = JSON.stringify({ code: 200, msg: '', data: [{ calendarId: '215059', id: 79643, calendarName: 'Derived CPI',
      locale: 'zh', star: 3, pubTimestamp: Date.parse(time), estimateValue: '-0.4', preValue: '0.4', pubValue: '0.1',
      countryCode: 'USA', countryName: 'United States' }] })
    return { state: 'succeeded' as const, body, acceptedBytes: Buffer.byteLength(body), status: 200, contentType: 'application/json' }
  })
  const shared = {
    storage, archive, evidenceReady: true, requestGovernanceQueue: queue,
    getApiKey: async () => 'derived-safe-key', requestJsonBody,
    readReadiness: async () => ({ enabled: true, hasCredential: true }),
    now: () => new Date(time), createCollectionId: () => `derived-${++sequence}`, cursorKey: Buffer.alloc(32, 1),
    readCapacity: () => ({ marketBytes: 0, walBytes: 0, freeBytes: 10 * 1024 ** 3, archiveAvailable: true })
  }
  // 采集那一半用 inner runtime（它会真的落观测行）；查询那一半用**composed calendar**——接线就在它里面。
  const runtime = createZeroXRouterCalendarManualRuntime({ ...shared, database: storage.database,
    evidence: createMacroCalendarEvidenceStore(archive) })
  const calendar = createStoredManualCalendar(shared)
  disposals.push(() => { calendar.dispose(); runtime.dispose(); queue.close(); storage.close(); rmSync(directory, { recursive: true, force: true }) })

  const refreshed = await runtime.refreshManual(scope)
  expect(refreshed, JSON.stringify(refreshed).slice(0, 300)).toMatchObject({ state: 'completed' })
  const row = (storage.database as DatabaseSync).prepare(`select provider_id, source_event_id from mi_macro_calendar_market_event_observations
    where event_kind = 'economic-indicator' limit 1`).get() as { provider_id: string; source_event_id: string } | undefined
  expect(row, '采集确实落了一条 0xrouter 观测').toBeDefined()

  // 台账：这条源事件 id 对应的规范身份（与真库 `mi_calendar_event_source_ids` 同形）。
  storage.database.exec(`create table if not exists mi_calendar_event_source_ids (provider_id text not null,
    source_event_id text not null, country_code text not null, metric_key text not null, period_key text not null,
    first_scheduled_date text not null, observed_at text not null, primary key(provider_id, source_event_id))`)
  storage.database.prepare('insert or replace into mi_calendar_event_source_ids values (?,?,?,?,?,?,?)')
    .run(row!.provider_id, row!.source_event_id, 'US', 'US.CPI.NSA.YOY', '2026-08', '2026-09-10', time)

  const page = calendar.queryMonth({ month: scope.month, locale: scope.locale, asOf: '2026-09-10T02:00:00.000Z' })
  expect(page.state).toBe('available')
  if (page.state !== 'available') return
  const event = page.events[0]!
  // 没有身份时这两个字段根本不出现（那正是铅笔不画的原因）；有身份才有三段可拼。
  expect(event.eventNameKey).toBe('US.CPI.NSA.YOY')
  expect(event.periodKey).toBe('2026-08')
})
