// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { productText } from '../../../shared/i18n/productText'
import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { MarketValueRows, valueInputError } from './MarketValueRows'

const styles = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/features/macro/economic-calendar/economicCalendar.css'), 'utf8')
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const scoped = (node: React.ReactElement): React.ReactElement => <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>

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

/** 只挂这一块正文，不经过页面那一层：它自己的行为与它依赖的上下文都在这里断言。 */
async function render(input: MarketCalendarEvent, writer?: ReturnType<typeof client>, onValueChanged?: () => void) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(scoped(<MarketValueRows event={input} text={text}
    {...(writer === undefined ? {} : { client: writer })}
    {...(onValueChanged === undefined ? {} : { onValueChanged })} />)))
  const row = (key: string) => host.querySelector<HTMLElement>(`[data-market-value='${key}']`)!
  return { host, root, row }
}

const pencils = (row: HTMLElement) => row.querySelectorAll('button')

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

const enter = async (input: HTMLInputElement) =>
  act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })

it('puts a pencil after the value on both editable rows, and an empty slot on the one that is not', async () => {
  const { row } = await render(event(), client())

  expect(pencils(row('consensus'))).toHaveLength(1)
  expect(pencils(row('providerActual'))).toHaveLength(1)
  expect(pencils(row('providerPrevious'))).toHaveLength(0)
  expect(row('providerPrevious').querySelector('.mi-calendar-value__slot')).not.toBeNull()
})

it('keeps the pencil on a row that has no value at all', async () => {
  const { row } = await render(event({ consensus: null, providerActual: null }), client())
  expect(row('providerActual').textContent).toContain(text.market.missingValue)
  expect(pencils(row('providerActual'))).toHaveLength(1)
})

it('offers no pencil when the row has no value identity, so nothing is guessed', async () => {
  const { row } = await render(event({ eventNameKey: undefined, periodKey: undefined }), client())
  expect(pencils(row('providerActual'))).toHaveLength(0)
})

it('opens an input in place, focused and selected, and Esc returns focus to the pencil', async () => {
  const { row } = await render(event(), client())
  await click(pencils(row('providerActual'))[0]!)
  const input = row('providerActual').querySelector('input')!
  expect(document.activeElement).toBe(input)
  expect(input.selectionStart).toBe(0)
  expect(input.selectionEnd).toBe(input.value.length)

  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  expect(row('providerActual').querySelector('input')).toBeNull()
  expect(document.activeElement).toBe(pencils(row('providerActual'))[0])
})

it('accepts a multi-character number: the input is selected once, not on every keystroke', async () => {
  const { row } = await render(event(), client())
  await click(pencils(row('providerActual'))[0]!)
  const input = row('providerActual').querySelector('input')!
  await type(input, '')
  for (const character of ['2', '.', '9']) await type(input, (input.value ?? '') + character)
  expect(input.value).toBe('2.9')
})

it('saves on Enter with the three-segment identity, shows the value as the reader\'s, and gives focus back', async () => {
  const writer = client()
  const changed = vi.fn()
  const { row } = await render(event(), writer, changed)
  await click(pencils(row('providerActual'))[0]!)
  await type(row('providerActual').querySelector('input')!, '3.5')
  await enter(row('providerActual').querySelector('input')!)

  expect(writer.setManualValue).toHaveBeenCalledWith({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', actual: '3.5' })
  expect(row('providerActual').textContent).toContain('3.5')
  expect(row('providerActual').querySelector('.mi-calendar-value__manual')?.textContent).toContain(text.details.valueEdit.manual)
  const status = row('providerActual').querySelector('[role="status"]')
  expect(status?.className).toContain('mi-calendar-value__status')
  expect(row('providerActual').querySelector('input')).toBeNull()
  expect(document.activeElement).toBe(pencils(row('providerActual'))[0])
  expect(changed).toHaveBeenCalledOnce()
})

it('names the reason a value cannot be saved, and saves nothing', async () => {
  for (const [draft, sentence] of [['2.9%', text.details.valueEdit.unit], ['', text.details.valueEdit.empty],
    ['2.9432', text.details.valueEdit.decimals], ['1,2', text.details.valueEdit.format], ['约 3', text.details.valueEdit.format]] as const) {
    const writer = client()
    const { row } = await render(event(), writer)
    await click(pencils(row('providerActual'))[0]!)
    await type(row('providerActual').querySelector('input')!, draft)
    await click(pencils(row('providerActual'))[0]!)

    expect(row('providerActual').textContent, draft).toContain(sentence)
    expect(row('providerActual').querySelector('input')?.getAttribute('aria-invalid')).toBe('true')
    expect(writer.setManualValue, draft).not.toHaveBeenCalled()
  }
})

it('leaves the value alone when the save fails, and drops the failure once a retry succeeds', async () => {
  const writer = client({ state: 'rejected' })
  const { row } = await render(event(), writer)
  await click(pencils(row('providerActual'))[0]!)
  await type(row('providerActual').querySelector('input')!, '3.5')
  await enter(row('providerActual').querySelector('input')!)

  expect(row('providerActual').textContent).toContain(text.details.valueEdit.failed)
  expect(row('providerActual').querySelector('input')).not.toBeNull()

  writer.setManualValue.mockImplementation(async () => ({ state: 'saved' as const }))
  await enter(row('providerActual').querySelector('input')!)
  expect(row('providerActual').textContent).not.toContain(text.details.valueEdit.failed)
  expect(row('providerActual').textContent).toContain('3.5')
})

it('offers a clear only on a row that already holds the reader\'s value, and closes the editor after it', async () => {
  const writer = client({ state: 'cleared' })
  const changed = vi.fn()
  const { row } = await render(event({ providerActual: { displayValue: '3.5' }, valueSources: { actual: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' } }), writer, changed)

  expect(row('providerActual').textContent).toContain(text.details.valueEdit.manual)
  await click(pencils(row('providerActual'))[0]!)
  expect(row('providerActual').querySelectorAll('button')).toHaveLength(3)
  await click(row('providerActual').querySelectorAll('button')[2]!)

  expect(writer.clearManualValue).toHaveBeenCalledWith({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09' })
  expect(row('providerActual').querySelector('input')).toBeNull()
  expect(row('providerActual').textContent).not.toContain(text.details.valueEdit.manual)
  expect(changed).toHaveBeenCalledOnce()
})

it('marks a web-backfilled value with its source domain, and does not offer a clear for it', async () => {
  const writer = client()
  const { row } = await render(event({
    providerActual: { displayValue: '3.1%' },
    valueSources: { actual: 'web-backfill' },
    webBackfill: { actual: { domain: 'www.bls.gov', sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-10-15T12:41:00.000Z' } }
  }), writer)

  // 标记说清「不是官方口径、从哪找来的」；它不是读者填的，所以没有「清除」这条路。
  expect(row('providerActual').textContent).toContain(text.details.valueEdit.webBackfill.replace('{domain}', 'www.bls.gov'))
  expect(row('providerActual').getAttribute('data-manual')).toBeNull()
  expect(row('providerActual').querySelector('[data-web-backfill="www.bls.gov"]')).not.toBeNull()
})

it('submits the other manual side too, so editing one row cannot erase the other', async () => {
  const writer = client()
  const { row } = await render(event({
    consensus: { displayValue: '3.4%' }, providerActual: { displayValue: '3.5' },
    valueSources: { actual: 'manual', consensus: 'manual', updatedAt: '2026-11-28T04:10:00.000Z' }
  }), writer)

  await click(pencils(row('providerActual'))[0]!)
  await type(row('providerActual').querySelector('input')!, '3.6')
  await enter(row('providerActual').querySelector('input')!)
  expect(writer.setManualValue).toHaveBeenCalledWith({ countryCode: 'US', metricKey: 'CORE_CPI', periodKey: '2026-M09', consensus: '3.4%', actual: '3.6' })
})

it('has a rule for every class it puts in the DOM, and a row that can wrap its own sentence', () => {
  for (const className of ['mi-calendar-value', 'mi-calendar-value__slot', 'mi-calendar-value__input', 'mi-calendar-value__manual', 'mi-calendar-value__error', 'mi-calendar-value__status']) {
    expect(styles, className).toContain(`.${className}`)
  }
  // 错误句要占第二行：行规则没有 flex-wrap 时它会把值挤到右边。
  const rowRule = styles.split('\n').find(line => line.startsWith('.mi-economic-calendar__values div {'))
  expect(rowRule).toContain('flex-wrap: wrap')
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

/**
 * **铅笔只在写入口一定接受时才出现**（用户 2026-12-01：铅笔点开、改完保存不了，是假控件）。
 *
 * 判据与写入口同一个：`calendarValueKey`。以前是「三段字段都在就有铅笔」——段里带分隔符、
 * 段只有空白或超长时，字段在、键拼不出来，服务端 `rejected`，界面上却先给了铅笔。
 */
it('shows no pencil when the value identity cannot be keyed', async () => {
  // 指标码里带分隔符：`calendarValueKey` 拼不出合法键，写入口必然 rejected。
  const view = await render(event({ eventNameKey: 'US|CORE_CPI', periodKey: '2026-M09' }), client())
  const row = view.row('consensus')
  expect(pencils(row)).toHaveLength(0)
  // 不是默默不出现：行尾给一句原因（否则读者以为这个值本来就不让改）。
  expect(row.querySelector('[data-value-unwritable]')?.textContent).toBe(text.details.valueEdit.unavailable)
  await act(async () => view.root.unmount())
})

it('shows the pencil when the three-part identity keys cleanly, and saves', async () => {
  const writer = client()
  const view = await render(event(), writer)
  const row = view.row('consensus')
  expect(pencils(row).length).toBeGreaterThan(0)
  expect(row.querySelector('[data-value-unwritable]')).toBeNull()
  await click(pencils(row)[0]!)
  const input = row.querySelector('input')!
  await type(input, '3.2')
  await enter(input)
  expect(writer.setManualValue).toHaveBeenCalled()
  await act(async () => view.root.unmount())
})
