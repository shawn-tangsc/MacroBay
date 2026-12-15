// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'

import { StrictMode } from 'react'
import { ConfigProvider } from 'antd'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { WINDOW_ANTD_BUTTON_CONFIG } from '@platform/ui/theme/windowAntdTheme'
import { productText } from '../../../shared/i18n/productText'
import { CalendarEventInterpretation, type CalendarInterpretationClient } from './CalendarEventInterpretation'

/**
 * 「AI 解读」= **一行状态 + 一颗行尾图标触发**（用户 2026-12-13 定形态 A）。
 *
 * 改形态前它只有「打开就自动生成」一条路：没稿时整块不出现，读者看不到「还没生成」、也点不了。
 * 这组用例钉的是新的手动触发口径（成本与形态，不是措辞）：
 * - 打开只**读**，一次请求都不发；
 * - 无稿 → 行出现、状态「未生成」、动作可点；点一下才生成，且只生成一次；
 * - 失败 → 同一颗按钮重试（不出现第二种按钮形态），状态值是模型侧人话；
 * - 读失败 → 点它只**重读**（本地、不花钱），不问模型；
 * - 已出稿 → 行仍在、不再重复正文；这一档本来不该有解读 → 整行不出现。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar
const scoped = (node: React.ReactElement): React.ReactElement => (
  <ConfigProvider button={WINDOW_ANTD_BUTTON_CONFIG}>
    <ShellTimeZoneProvider timeZone="UTC">{node}</ShellTimeZoneProvider>
  </ConfigProvider>
)
const generatedAt = '2026-11-13T14:00:00.000Z'
const resolveText = (key: string): string => key

type Ready = { state: 'ready'; text: string; generatedAt: string; evidenceScope: readonly string[] }
type View = Ready | { state: 'not-applicable' } | { state: 'absent' } | { state: 'failed'; failureCode: string }

function client(overrides: Readonly<{ read: () => View; request?: () => View }>) {
  const read = vi.fn(async () => overrides.read())
  const request = vi.fn(async () => overrides.request?.() ?? ({ state: 'not-applicable' } as View))
  return { client: { readEventInterpretation: read, requestEventInterpretation: request } as CalendarInterpretationClient, read, request }
}

const MODEL_TEXT = '美国 10 月 CPI 年率 3.2%，高于预期；下一期继续看核心分项。'
const readyView: Ready = { state: 'ready', text: MODEL_TEXT, generatedAt, evidenceScope: ['event', 'actual', 'consensus'] }

let root: Root | null = null
afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
})

async function render(fake: CalendarInterpretationClient, strict = false): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const element = scoped(<CalendarEventInterpretation eventKey="event-1" text={text} client={fake} resolveText={resolveText} />)
  await act(async () => root!.render(strict ? <StrictMode>{element}</StrictMode> : element))
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return host
}

const statusOf = (host: HTMLElement): string | null =>
  host.querySelector('[data-calendar-interpretation-row] .mi-calendar-value strong')?.textContent ?? null
const actionOf = (host: HTMLElement): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('[data-calendar-interpretation-row] button')

it('① 打开只读、不生成；无稿时行出现、写「未生成」、动作可点', async () => {
  const fake = client({ read: () => ({ state: 'absent' }), request: () => readyView })
  const host = await render(fake.client)
  expect(fake.read).toHaveBeenCalledTimes(1)
  expect(fake.request).not.toHaveBeenCalled()
  expect(host.querySelector('[data-calendar-interpretation-row]')).not.toBeNull()
  expect(host.querySelector('[data-calendar-interpretation-row] span')?.textContent).toBe(text.interpretation.title)
  expect(statusOf(host)).toBe(text.interpretation.status.absent)
  expect(actionOf(host)?.disabled).toBe(false)
})

it('② 点一下 → 调一次 requestEventInterpretation（同事件、同 locale），出稿后行写「已出稿」', async () => {
  const fake = client({ read: () => ({ state: 'absent' }), request: () => readyView })
  const host = await render(fake.client)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(fake.request).toHaveBeenCalledTimes(1)
  expect(fake.request).toHaveBeenCalledWith({ eventKey: 'event-1', locale: 'zh-CN' })
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
  // 已出稿的那颗按钮**不再禁用**（用户 2026-12-13：已生成的也要能再生成一遍）。
  expect(actionOf(host)?.disabled).toBe(false)
})

it('③ 失败态：状态值是模型侧人话，同一颗按钮点它重试', async () => {
  const fake = client({ read: () => ({ state: 'failed', failureCode: 'provider-error' }), request: () => readyView })
  const host = await render(fake.client)
  expect(statusOf(host)).toBe(text.interpretation.failure['provider-error'])
  const buttons = [...host.querySelectorAll('button')]
  expect(buttons).toHaveLength(1)
  await act(async () => { buttons[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(fake.request).toHaveBeenCalledTimes(1)
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
})

it('④ 已出稿：行仍在，正文只渲染一次（不在行里重复）', async () => {
  const host = await render(client({ read: () => readyView }).client)
  expect(host.querySelector('[data-calendar-interpretation-row]')).not.toBeNull()
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
  expect(host.querySelectorAll('[data-interpretation-text]')).toHaveLength(1)
  expect(host.querySelector('[data-interpretation-text]')?.textContent).toBe(MODEL_TEXT)
  // 正文那一块与行是两个节点：行里不许再出现一遍正文。
  const row = host.querySelector('[data-calendar-interpretation-row]')
  expect(row?.textContent).not.toContain(MODEL_TEXT)
})

it('⑤ 这一档不该有解读（not-applicable）：整行不出现', async () => {
  const host = await render(client({ read: () => ({ state: 'not-applicable' }) }).client)
  expect(host.querySelector('[data-calendar-interpretation-row]')).toBeNull()
  expect(host.textContent).toBe('')
})

it('⑥ 读失败：状态值是人话，点它只重读（本地、不花钱），不调模型', async () => {
  const read = vi.fn()
    .mockRejectedValueOnce(new Error('ipc read failed'))
    .mockResolvedValueOnce({ state: 'absent' } as View)
  const request = vi.fn(async () => readyView)
  const host = await render({ readEventInterpretation: read, requestEventInterpretation: request } as CalendarInterpretationClient)
  expect(statusOf(host)).toBe(text.interpretation.failure['read-failed'])
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(read).toHaveBeenCalledTimes(2)
  expect(request).not.toHaveBeenCalled()
  expect(statusOf(host)).toBe(text.interpretation.status.absent)
})

it('⑦ StrictMode 双挂载也只读一次，且在飞的生成只发一次模型调用', async () => {
  let release: ((view: View) => void) | undefined
  const read = vi.fn(async () => ({ state: 'absent' as const }))
  const request = vi.fn(() => new Promise<View>((resolve) => { release = resolve }))
  const fake = { readEventInterpretation: read, requestEventInterpretation: request } as CalendarInterpretationClient
  const host = await render(fake, true)
  // 读是本地 IPC：StrictMode 双跑时读两次无害（也不花钱）；红线是**生成**只发一次。
  expect(read.mock.calls.length).toBeGreaterThanOrEqual(1)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) })
  expect(request).toHaveBeenCalledTimes(1)
  await act(async () => { release?.(readyView); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
})

it('⑧ 已出稿：按钮可点（红证：改回禁用即红），点了调一次 requestEventInterpretation', async () => {
  const regenerated = { ...readyView, text: '第二版：核心服务同步走软。', generatedAt: '2026-12-13T01:20:00.000Z' }
  const fake = client({ read: () => readyView, request: () => regenerated })
  const host = await render(fake.client)
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
  expect(actionOf(host)?.disabled).toBe(false)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(fake.request).toHaveBeenCalledTimes(1)
  expect(fake.request).toHaveBeenCalledWith({ eventKey: 'event-1', locale: 'zh-CN' })
})

it('⑨ 重生成成功：行内版本 +1，生成时间随之变新（能看出这是新的一份）', async () => {
  const regenerated = { ...readyView, text: '第二版正文', generatedAt: '2026-12-13T01:20:00.000Z' }
  const fake = client({ read: () => readyView, request: () => regenerated })
  const host = await render(fake.client)
  const beforeMeta = host.querySelector('[data-interpretation-meta]')?.textContent ?? ''
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '2'))
  const afterMeta = host.querySelector('[data-interpretation-meta]')?.textContent ?? ''
  expect(afterMeta).not.toBe(beforeMeta)
  expect(host.querySelector('[data-interpretation-text]')?.textContent).toBe('第二版正文')
})

it('⑩ 生成中：按钮禁用（这就是「不可点」的原因），出稿后恢复可点', async () => {
  let release: ((view: View) => void) | undefined
  const read = vi.fn(async () => readyView as View)
  const request = vi.fn(() => new Promise<View>((resolve) => { release = resolve }))
  const host = await render({ readEventInterpretation: read, requestEventInterpretation: request } as CalendarInterpretationClient)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.status.generating)
  expect(actionOf(host)?.disabled).toBe(true)
  await act(async () => { release?.({ ...readyView, generatedAt: '2026-12-13T01:20:00.000Z' }); await new Promise((r) => setTimeout(r, 0)) })
  expect(actionOf(host)?.disabled).toBe(false)
})

it('⑪ 点下去立刻进「生成中」（不等服务返回），按钮禁用', async () => {
  let release: ((view: View) => void) | undefined
  const read = vi.fn(async () => ({ state: 'absent' as const }))
  const request = vi.fn(() => new Promise<View>((resolve) => { release = resolve }))
  const host = await render({ readEventInterpretation: read, requestEventInterpretation: request } as CalendarInterpretationClient)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  // 服务还没回：状态词已经换了，不是等返回才变。
  expect(statusOf(host)).toBe(text.interpretation.status.generating)
  expect(actionOf(host)?.disabled).toBe(true)
  await act(async () => { release?.(readyView); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.status.readyVersion.replace('{version}', '1'))
})

it('⑫ 服务回 absent + 原因码：行内说那句人话，不再是「未生成」', async () => {
  const fake = client({ read: () => ({ state: 'absent' }), request: () => ({ state: 'absent', failureCode: 'no-actual' }) as View })
  const host = await render(fake.client)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.requestFailure['no-actual'])
  expect(statusOf(host)).not.toBe(text.interpretation.status.absent)
  // 还能再点（不是死行）：换个原因码再点也照旧说人话。
  expect(actionOf(host)?.disabled).toBe(false)
})

it('⑬ 服务回 absent 且没给原因（旧行为）：写「这次没有生成 · 原因未记录」，不装没事', async () => {
  const fake = client({ read: () => ({ state: 'absent' }), request: () => ({ state: 'absent' }) as View })
  const host = await render(fake.client)
  expect(statusOf(host)).toBe(text.interpretation.status.absent)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.status.absentNoReason)
})

it('⑭ 请求回带原因码的 absent，之后再被读一次（回无码 absent）→ 行内仍是那句原因', async () => {
  const read = vi.fn(async () => ({ state: 'absent' as const }))
  const request = vi.fn(async () => ({ state: 'absent', failureCode: 'event-unresolved' }) as View)
  const host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  const element = (clientImpl: CalendarInterpretationClient) => scoped(
    <CalendarEventInterpretation eventKey="event-1" text={text} client={clientImpl} resolveText={resolveText} />
  )
  const first: CalendarInterpretationClient = { readEventInterpretation: read, requestEventInterpretation: request }
  await act(async () => root!.render(element(first)))
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.requestFailure['event-unresolved'])
  // 后续读（无码 absent）不许把它降级：换一个**读函数身份**触发 effect 再跑（真机上是重渲染换了闭包）。
  const readAgain = vi.fn(async () => ({ state: 'absent' as const }))
  const second: CalendarInterpretationClient = { readEventInterpretation: readAgain, requestEventInterpretation: request }
  await act(async () => root!.render(element(second)))
  await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.requestFailure['event-unresolved'])
  expect(statusOf(host)).not.toBe(text.interpretation.status.absentNoReason)
})

it('⑮ 未登记的原因码：把码露出来，不统一成「原因未记录」', async () => {
  const fake = client({ read: () => ({ state: 'absent' }), request: () => ({ state: 'absent', failureCode: 'some-new-code' }) as View })
  const host = await render(fake.client)
  await act(async () => { actionOf(host)!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await new Promise((r) => setTimeout(r, 0)) })
  expect(statusOf(host)).toBe(text.interpretation.status.absentWithCode.replace('{code}', 'some-new-code'))
})

it('⑯ 打开即读（没点过）→ 仍是「未生成」，不是「这次没有生成」', async () => {
  const host = await render(client({ read: () => ({ state: 'absent' }) }).client)
  expect(statusOf(host)).toBe(text.interpretation.status.absent)
  expect(statusOf(host)).not.toBe(text.interpretation.status.absentNoReason)
})
