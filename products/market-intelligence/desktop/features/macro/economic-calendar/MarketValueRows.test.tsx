// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../../shared/i18n/productText'
import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { valueInputError } from './MarketValueRows'

const styles = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/macro/economic-calendar/economicCalendar.css'), 'utf8')
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>

/** 一条市场观测：没有源给的预期，公布值 3.1%，身份三段齐全（有身份才有铅笔）。 */
function event(overrides: Partial<MarketCalendarEvent> = {}): MarketCalendarEvent {
  return {
    eventKey: '00000000-0000-4000-8000-0000000000a1', title: '美国 核心 CPI 年率', countryCode: 'US',
    eventType: 'economic-indicator', importance: 'high', scheduledAt: '2026-10-15T12:30:00.000Z',
    consensus: null, providerPrevious: { displayValue: '3.0%' }, providerActual: { displayValue: '3.1%' },
    source: 'Narwhal', sourceObservedAt: '2026-10-15T13:00:00.000Z', coverage: 'observed-unverified',
    eventNameKey: 'CORE_CPI', periodKey: '2026-M09', ...overrides
  }
}

function client(result: { state: 'saved' | 'cleared' | 'rejected' } = { state: 'saved' }) {
  return { setManualValue: vi.fn(async () => result), clearManualValue: vi.fn(async () => result) }
}

async function render(input: MarketCalendarEvent, writer?: ReturnType<typeof client>) {
  const { MarketCalendarInspector } = await import('./MarketCalendarEvents')
  const host = document.createElement('div')
  // 焦点断言需要在文档里：脱离文档的节点拿不到 activeElement。
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(scoped(<MarketCalendarInspector event={input} text={text}
    {...(writer === undefined ? {} : { valueClient: writer })} />)))
  const row = (key: string) => host.querySelector<HTMLElement>(`[data-market-value='${key}']`)!
  return { host, root, row, cleanup: () => { root.unmount(); host.remove() }, rerender: async (next: MarketCalendarEvent) => {
    await act(async () => root.render(scoped(<MarketCalendarInspector event={next} text={text}
      {...(writer === undefined ? {} : { valueClient: writer })} />)))
  } }
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(element: Element | null): Promise<void> {
  await act(async () => { (element as HTMLElement).click() })
}

const pencils = (row: HTMLElement) => row.querySelectorAll('button')

it('puts a pencil after the value on both editable rows, and an empty slot on the one that is not', async () => {
  const { row } = await render(event(), client())

  expect(pencils(row('consensus'))).toHaveLength(1)
  expect(pencils(row('actual'))).toHaveLength(1)
  // 前值不参与预期差，不编辑：没有铅笔，但留同宽空槽让三行数字右缘对齐。
  expect(pencils(row('providerPrevious'))).toHaveLength(0)
  expect(row('providerPrevious').querySelector('.mi-calendar-value__slot')).not.toBeNull()
})

it('keeps the pencil on a row that has no value at all', async () => {
  const { row } = await render(event({ consensus: null, providerActual: null }), client())

  expect(row('actual').textContent).toContain(text.market.missingValue)
  expect(pencils(row('actual'))).toHaveLength(1)
})

it('offers no pencil when the row has no value identity, so nothing is guessed', async () => {
  const { row } = await render(event({ eventNameKey: undefined, periodKey: undefined }), client())

  expect(pencils(row('consensus'))).toHaveLength(0)
  expect(pencils(row('actual'))).toHaveLength(0)
})

it('opens an input in place, focused and selected, and Esc returns focus to the pencil', async () => {
  const { row } = await render(event(), client())
  const pencil = pencils(row('actual'))[0]!

  await click(pencil)
  const input = row('actual').querySelector('input')!
  expect(input).not.toBeNull()
  expect(document.activeElement).toBe(input)
  expect(input.selectionStart).toBe(0)
  expect(input.selectionEnd).toBe(input.value.length)
  // 没有浮层：输入框就在那一行里。
  expect(row('actual').contains(input)).toBe(true)

  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(row('actual').querySelector('input')).toBeNull()
  expect(document.activeElement).toBe(pencils(row('actual'))[0])
})

it('saves on Enter with the three-segment identity and shows the value as the reader\'s', async () => {
  const writer = client()
  const { row } = await render(event(), writer)

  await click(pencils(row('actual'))[0]!)
  await type(row('actual').querySelector('input')!, '3.5')
  await act(async () => { row('actual').querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

  expect(writer.setManualValue).toHaveBeenCalledWith({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: '3.5' })
  expect(row('actual').textContent).toContain('3.5')
  // 「人工」跟行名走。
  expect(row('actual').querySelector('.mi-calendar-value__manual')?.textContent).toContain(text.details.valueEdit.manual)
  // 「已保存」只给读屏：它出现在视觉隐藏的 status 里，不是一行可见的字。
  const status = row('actual').querySelector('[role="status"]')
  expect(status?.textContent).toBe(text.details.valueEdit.saved)
  expect(status?.className).toContain('mi-calendar-value__status')
  const visible = [...row('actual').querySelectorAll('*')]
    .filter(element => element.textContent === text.details.valueEdit.saved && !element.classList.contains('mi-calendar-value__status'))
  expect(visible).toEqual([])
})

it('names the reason a value cannot be saved, and saves nothing', async () => {
  for (const [draft, sentence] of [['2.9%', text.details.valueEdit.unit], ['', text.details.valueEdit.empty],
    ['2.9432', text.details.valueEdit.decimals], ['1,2', text.details.valueEdit.format], ['约 3', text.details.valueEdit.format]] as const) {
    const writer = client()
    const { row } = await render(event(), writer)
    await click(pencils(row('actual'))[0]!)
    await type(row('actual').querySelector('input')!, draft)
    await click(row('actual').querySelectorAll('button')[0]!)

    expect(row('actual').textContent, draft).toContain(sentence)
    expect(row('actual').querySelector('input')?.getAttribute('aria-invalid')).toBe('true')
    expect(writer.setManualValue, draft).not.toHaveBeenCalled()
  }
})

it('leaves the value alone and says so when the save fails, keeping what was typed', async () => {
  const writer = client({ state: 'rejected' })
  const { row } = await render(event(), writer)

  await click(pencils(row('actual'))[0]!)
  await type(row('actual').querySelector('input')!, '3.5')
  await act(async () => { row('actual').querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

  expect(row('actual').textContent).toContain(text.details.valueEdit.failed)
  expect(row('actual').querySelector('input')).not.toBeNull()
  expect(row('actual').textContent).not.toContain('3.5')
})

it('offers a clear only on a row that already holds the reader\'s value, and goes back to the source', async () => {
  const writer = client({ state: 'cleared' })
  const { row } = await render(event({ providerActual: { displayValue: '3.5' }, valueSources: { actual: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' } }), writer)

  expect(row('actual').textContent).toContain(text.details.valueEdit.manual)
  // 清除在编辑态里、输入框旁：没有人工值时它无事可做，所以只在有人工值时出现。
  await click(pencils(row('actual'))[0]!)
  expect(row('actual').querySelectorAll('button')).toHaveLength(3)
  await click(row('actual').querySelectorAll('button')[2]!)

  // 另一侧没有人工值，所以清一侧就等于清整条覆盖。
  expect(writer.clearManualValue).toHaveBeenCalledWith({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09' })
  expect(row('actual').textContent).not.toContain(text.details.valueEdit.manual)
})

it('submits the other manual side too, so editing one row cannot erase the other', async () => {
  const writer = client()
  const { row } = await render(event({
    consensus: { displayValue: '3.4%' }, providerActual: { displayValue: '3.5' },
    valueSources: { actual: 'manual', consensus: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' }
  }), writer)

  await click(pencils(row('actual'))[0]!)
  await type(row('actual').querySelector('input')!, '3.6')
  await act(async () => { row('actual').querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

  expect(writer.setManualValue).toHaveBeenCalledWith({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', consensus: '3.4%', actual: '3.6' })
})

it('has a rule for every class it puts in the DOM, so the shape is not luck', () => {
  for (const className of ['mi-calendar-value', 'mi-calendar-value__slot', 'mi-calendar-value__input', 'mi-calendar-value__manual', 'mi-calendar-value__error', 'mi-calendar-value__status']) {
    expect(styles, className).toContain(`.${className}`)
  }
})

it('classifies the four bad shapes in the order the sentences expect', () => {
  expect(valueInputError('')).toBe('empty')
  expect(valueInputError('2.9%')).toBe('unit')
  expect(valueInputError('2.9万')).toBe('unit')
  expect(valueInputError('2.9432')).toBe('decimals')
  expect(valueInputError('1,2')).toBe('format')
  expect(valueInputError('约 3')).toBe('format')
  expect(valueInputError('+3')).toBe('format')
  expect(valueInputError('.5')).toBe('format')
  expect(valueInputError('3.')).toBe('format')
  expect(valueInputError('-0.4')).toBeUndefined()
  expect(valueInputError('3')).toBeUndefined()
})
