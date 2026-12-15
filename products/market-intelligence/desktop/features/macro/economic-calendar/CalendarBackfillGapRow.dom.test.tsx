// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { productText } from '../../../shared/i18n/productText'
import type { CalendarBackfillDayStateResult, CalendarBackfillItemState } from '../../../../contracts/macro/economicCalendarQueryContracts'
import type { CalendarBackfillClient } from '../../../shared/ipc/macroCalendarBackfillClient'
import { CalendarBackfillGapRow } from './CalendarBackfillGapRow'
import { useCalendarDayBackfillEntry } from './CalendarDayBackfillEntry'

/**
 * **「今天还有 N 条缺预期」那行**（2026-12-10 第 ④ 个触发点；Chief 五条判据）。
 *
 * 这里钉住的是形态与同源：
 * ① `N = 0` 时**整行不渲染**（不是渲染成不可点）；
 * ② 整行是一颗按钮，行内**没有第二个控件**（IconButton 进了行内即红）；
 * ③ 可访问名带 N（中文文案里带同一个数）；
 * ④ N 与列表行尾那颗查询**同一个判据**（`missingConsensus`：有入口且还没有值）——
 *    有一条已有预期的事件时，N 不数它、它那行也不挂按钮。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const resolve = (key: string): string => key

function render(node: React.ReactElement) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  return { host, root, paint: async (next: React.ReactElement) => act(async () => root.render(next)) }
}

const item = (value: Partial<CalendarBackfillItemState> & { item: CalendarBackfillItemState['item'] }): CalendarBackfillItemState =>
  ({ available: true, state: 'idle', ...value })

/** 一天两条：一条缺预期（要数），一条已经有预期（不数）。 */
const dayState: CalendarBackfillDayStateResult = { state: 'available', events: [
  { countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-11', items: [item({ item: 'consensus' })] },
  { countryCode: 'US', metricKey: 'US.CPI.SA.MOM', periodKey: '2026-11',
    items: [item({ item: 'consensus', consensusPresent: true })] }
] }

function clientOf(state: CalendarBackfillDayStateResult): CalendarBackfillClient & { requestCalendarBackfill: ReturnType<typeof vi.fn> } {
  return {
    readCalendarBackfillDayState: vi.fn(async () => state),
    requestCalendarBackfill: vi.fn(async () => ({ state, enqueued: 1 })),
    readCalendarBackfillState: vi.fn(),
    requestTodayBackfill: vi.fn()
  } as never
}

/** 把 hook 的产出挂出来：一行 + 两条假事件的行尾动作，便于同时断言 N 与列表。 */
function Harness({ client, onOpen }: { client: CalendarBackfillClient; onOpen: () => void }) {
  const entry = useCalendarDayBackfillEntry({ date: '2026-12-10', text, resolveText: resolve, client, onOpen })
  const marketItem = (eventKey: string, extra: Record<string, unknown>) => ({
    key: eventKey, date: '2026-12-10', time: '13:30', source: 'market' as const,
    event: { eventKey, title: 'CPI', countryCode: 'US', eventNameKey: eventKey, periodKey: '2026-11',
      scheduledAt: '2026-12-10T13:30:00.000Z', coverage: 'available', ...extra }
  })
  return <div>
    {entry.row}
    <div data-row="yoy">{entry.trailingOf(marketItem('US.CPI.NSA.YOY', {}) as never) ?? null}</div>
    <div data-row="mom">{entry.trailingOf(marketItem('US.CPI.SA.MOM', {}) as never) ?? null}</div>
  </div>
}

it('N = 0 时整行不渲染（不是渲染成不可点）', async () => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<CalendarBackfillGapRow count={0} onOpen={() => undefined} text={text} />))
  expect(host.querySelector('[data-backfill-gap]')).toBeNull()
})

it('N = 3：整行一颗按钮、行内没有第二个控件，可访问名带这个数', async () => {
  const onOpen = vi.fn()
  const host = await render(<CalendarBackfillGapRow count={3} onOpen={onOpen} text={text} />)
  await host.paint(<CalendarBackfillGapRow count={3} onOpen={onOpen} text={text} />)
  const row = host.host.querySelector<HTMLElement>('[data-backfill-gap]')!
  expect(row.tagName).toBe('BUTTON')
  // 行内不许有第二个控件：IconButton 进来即红。
  expect(row.querySelectorAll('button, [role="button"]')).toHaveLength(0)
  expect(row.getAttribute('aria-label')).toContain('3')
  expect(row.textContent).toContain('3')
  await act(async () => { row.click() })
  expect(onOpen).toHaveBeenCalledTimes(1)
})

it('N 与列表行尾按钮同一个判据：已有预期的那条不数、也不挂按钮', async () => {
  const client = clientOf(dayState)
  const host = await render(<Harness client={client} onOpen={() => undefined} />)
  await host.paint(<Harness client={client} onOpen={() => undefined} />)
  // 取数用的是**给进来的那一天**（抽屉按设置时区算的「读者今天」），组件不自己拿 UTC 今天重算。
  expect(client.readCalendarBackfillDayState).toHaveBeenCalledWith({ date: '2026-12-10' })
  // 等 day-state 落地
  await act(async () => { await Promise.resolve() })
  const row = host.host.querySelector<HTMLElement>('[data-backfill-gap]')
  expect(row?.getAttribute('data-backfill-gap')).toBe('1')
  expect(host.host.querySelector('[data-row="yoy"] [data-backfill]')).not.toBeNull()
  expect(host.host.querySelector('[data-row="mom"] [data-backfill]')).toBeNull()
  // 行尾那颗走的是**同一个写入口**（`requestCalendarBackfill`）：另开一条「只给这列表用」的路即红。
  await act(async () => { host.host.querySelector<HTMLElement>('[data-row="yoy"] [data-backfill] button')!.click() })
  expect(client.requestCalendarBackfill).toHaveBeenCalledTimes(1)
  expect(client.requestCalendarBackfill.mock.calls[0]![0]).toMatchObject({
    identity: { countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-11' }, items: ['consensus'] })
})
