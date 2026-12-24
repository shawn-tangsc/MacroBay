import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { wireCalendarBroadcastWorkLog } from '@capabilities/event-watch'

/**
 * 播报内容模块仍然算出对象/期次/发布日/摘要（历史殿行与 ZSH 标题都靠它）；
 * 播报不再写殿的工作记录（用户 2026-12-25：只进 ZSH），这里直接验接线交给写点的内容。
 */
function setup() {
  const calendar = new DatabaseSync(':memory:')
  const entries: Array<{
    titleParams?: Readonly<Record<string, string | number>>
    payload?: Readonly<Record<string, unknown>>
  }> = []
  const wired = wireCalendarBroadcastWorkLog({
    database: calendar,
    workLogWrites: {
      broadcastSaved: (entry) => { entries.push(entry); return true },
      backfillBusinessRows: () => 0
    }
  })
  return { calendar, wired, entries }
}

describe('播报内容：对象、期次与摘要仍由内容模块一处生成', () => {
  it('期次与预期一致 → 摘要写「预期 X · 待公布」，期次与发布日各占一个参数', () => {
    const h = setup()
    h.wired.log.record({
      id: 'auto:2', trigger: 'auto', slot: '10min', scheduledAt: '2026-12-10T13:30:00.000Z',
      items: ['CPI 年率 · 美国'], objectNames: ['CPI 年率'], summary: 'CPI 年率 · 美国 · 10 分钟后',
      submit: { state: 'delivered' }, submittedAt: '2026-12-10T13:20:00.000Z', itemKeys: ['event-1'],
      workLogFacts: { periodKey: '2026-11', consensus: '3.7%' }
    })
    expect(h.entries[0]!.titleParams).toMatchObject({
      trigger: 'calendar-broadcast', object: 'CPI 年率', period: '2026-11 期', releasedOn: '12-10 发布'
    })
    expect(h.entries[0]!.payload).toMatchObject({ summary: '预期 3.7% · 待公布' })
    h.calendar.close()
  })

  it('批内期次/预期不一致 → 多值期次、摘要降级成条数（不拿第一条代表整批）', () => {
    const h = setup()
    h.wired.log.record({
      id: 'auto:3', trigger: 'auto', slot: '1h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: ['核心 PPI 年率 · 美国', '核心 PPI 月率 · 美国', '纽约联储制造业就业 · 美国'],
      objectNames: ['核心 PPI 年率', '核心 PPI 月率', '纽约联储制造业就业'],
      summary: '三条', submit: { state: 'delivered' }, submittedAt: '2026-12-15T13:20:00.000Z',
      itemKeys: ['k1', 'k2', 'k3'],
      workLogFacts: { items: [
        { periodKey: '2026-11', consensus: '5.0%' },
        { periodKey: '2026-11', consensus: '0.2%' },
        { periodKey: '2026-12' }
      ] }
    })
    const params = h.entries[0]!.titleParams as Record<string, string>
    expect(params.period, '不许挑一个期次代表整批').toBeUndefined()
    expect(params.periods).toBe('2026-11 期 / 2026-12 期')
    const summary = String((h.entries[0]!.payload as { summary?: string }).summary ?? '')
    expect(summary).not.toContain('预期')
    expect(summary).toBe('本批 3 条 · 待公布')
    h.calendar.close()
  })

  it('批内期次与预期全同 → 照旧写单一期次与「预期 X」', () => {
    const h = setup()
    h.wired.log.record({
      id: 'auto:4', trigger: 'auto', slot: '1h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: ['CPI 年率 · 美国', '核心 CPI 年率 · 美国'],
      objectNames: ['CPI 年率', '核心 CPI 年率'],
      summary: '两条', submit: { state: 'delivered' }, submittedAt: '2026-12-15T13:20:00.000Z',
      itemKeys: ['k1', 'k2'],
      workLogFacts: { items: [{ periodKey: '2026-11', consensus: '3.7%' },
        { periodKey: '2026-11', consensus: '3.7%' }] }
    })
    const params = h.entries[0]!.titleParams as Record<string, string>
    expect(params.period).toBe('2026-11 期')
    expect(params.periods).toBeUndefined()
    expect((h.entries[0]!.payload as { summary?: string }).summary).toBe('预期 3.7% · 待公布')
    h.calendar.close()
  })

  it('object 不带国家：≤3 条写「A + B」，超过写「首条 等 N 条」（N = 本批实际条数）', () => {
    const h = setup()
    const items = ['核心 PPI 年率', '核心 PPI 月率', 'PPI 年率', 'PPI 月率', '纽约联储制造业']
    h.wired.log.record({
      id: 'auto:5', trigger: 'auto', slot: '24h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: items.map((name) => `${name} · 美国`), objectNames: items,
      summary: '…', submit: { state: 'delivered' }, submittedAt: '2026-12-11T11:22:15.780Z'
    })
    const params = h.entries[0]!.titleParams as { object: string }
    expect(params.object).toBe('核心 PPI 年率 等 5 条')
    expect(params.object).not.toContain('美国')

    const h2 = setup()
    h2.wired.log.record({
      id: 'auto:6', trigger: 'auto', slot: '24h', scheduledAt: '2026-12-15T13:30:00.000Z',
      items: ['核心 PPI 年率 · 美国', '核心 PPI 月率 · 美国'], objectNames: ['核心 PPI 年率', '核心 PPI 月率'],
      summary: '…', submit: { state: 'delivered' }, submittedAt: '2026-12-11T11:22:15.780Z'
    })
    expect((h2.entries[0]!.titleParams as { object: string }).object).toBe('核心 PPI 年率 + 核心 PPI 月率')
    h.calendar.close(); h2.calendar.close()
  })
})
