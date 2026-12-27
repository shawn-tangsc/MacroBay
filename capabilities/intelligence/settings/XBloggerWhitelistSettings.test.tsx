// @vitest-environment happy-dom
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderWithConfirm, type ConfirmHarness } from '@platform/ui/components/confirm/confirmTestSupport'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import type { XBloggerWhitelistAccount, XBloggerWhitelistView } from '../contracts/xBloggerWhitelist'
import { XBloggerWhitelistSettings } from './XBloggerWhitelistSettings'

const A = (restId: string, handle: string, label?: string, description?: string): XBloggerWhitelistAccount => ({
  restId,
  handle,
  ...(label === undefined ? {} : { label }),
  ...(description === undefined ? {} : { description }),
  tier: 'kol'
})
const DEFAULTS: readonly XBloggerWhitelistAccount[] = [
  A('302505363', 'ki_young_ju', 'Ki Young Ju', 'CryptoQuant 创始人兼 CEO'),
  A('1499656309565657089', 'EmberCN', 'EmberCN', '链上数据分析博主')
]
const VIEW: XBloggerWhitelistView = { accounts: DEFAULTS, isDefault: true, defaults: DEFAULTS }

let harness: ConfirmHarness | undefined
afterEach(async () => {
  await harness?.unmount()
  harness = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Call = Readonly<{ method: string; payload: unknown }>
type Resolve = { state: 'ok'; account: XBloggerWhitelistAccount } | { state: 'not-found' } | { state: 'unavailable' }

function stubBridge(initial: XBloggerWhitelistView, options: Readonly<{
  failRead?: boolean
  failSave?: boolean
  resolve?: (handle: string) => Resolve
}> = {}) {
  const calls: Call[] = []
  const state = { view: initial }
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    if (method === 'intelligence.getXBloggerWhitelist') {
      if (options.failRead === true) throw new Error('read failed')
      return state.view
    }
    if (method === 'intelligence.resolveXBloggerAccount') {
      const handle = (payload as { handle: string }).handle
      return options.resolve?.(handle) ?? {
        state: 'ok', account: A(`id:${handle.toLowerCase()}`, handle, `Name ${handle}`)
      }
    }
    if (method === 'intelligence.saveXBloggerWhitelist') {
      if (options.failSave === true) throw new Error('save failed')
      const accounts = (payload as { accounts: XBloggerWhitelistAccount[] }).accounts
      state.view = { accounts, isDefault: false, updatedAt: 'saved', defaults: DEFAULTS }
      return state.view
    }
    throw new Error(`unexpected method: ${method}`)
  })
  vi.stubGlobal('platform', { products: { invoke } })
  return { calls, state }
}

type Pane = { dirty: boolean; saving?: boolean; failure?: string; save?: () => void }

async function mount(
  initial: XBloggerWhitelistView = VIEW,
  options: Readonly<{ failRead?: boolean; failSave?: boolean; resolve?: (handle: string) => Resolve }> = {}
): Promise<{ view: ConfirmHarness; calls: Call[]; pane: { current: Pane | undefined } }> {
  const { calls } = stubBridge(initial, options)
  const pane: { current: Pane | undefined } = { current: undefined }
  const view = renderWithConfirm(
    <ShellLanguageProvider language="zh-CN">
      <XBloggerWhitelistSettings onState={(next) => { pane.current = next }} />
    </ShellLanguageProvider>
  )
  harness = view
  await settle(view)
  return { view, calls, pane }
}

async function settle(view: ConfirmHarness): Promise<void> {
  await view.settle()
  await view.settle()
}

function inputByAria(host: HTMLElement, aria: string): HTMLInputElement {
  const element = host.querySelector<HTMLInputElement>(`input[aria-label="${aria}"]`)
  if (element === null) throw new Error(`input not found: ${aria}`)
  return element
}

async function setInput(element: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function click(element: Element | null | undefined): Promise<void> {
  if (element === null || element === undefined) throw new Error('element not found')
  await act(async () => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
}

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => (button.textContent ?? '').replace(/\s+/gu, '') === text)
}

describe('情报黑市设置 · X 博主白名单（即时保存、无上限、带描述）', () => {
  it('读取失败：整节错误态 + productReason + 重试，不展示默认名单', async () => {
    const { view } = await mount(VIEW, { failRead: true })
    expect(view.host.textContent).toContain('博主名单没有读出来。')
    expect(view.host.querySelectorAll('.xwl-row')).toHaveLength(0)
    expect(view.host.textContent).not.toContain('ki_young_ju')
  })

  it('正常：显示显示名 + @handle + 描述、计数不带 /20、不展示数字账号 ID；无保存/取消更改按钮，onState 恒 dirty=false', async () => {
    const { view, pane } = await mount()
    expect(view.host.querySelector('h3')?.textContent).toContain('博主名单')
    expect(view.host.querySelector('.xwl-count')?.textContent).toBe('2')
    expect(view.host.textContent).toContain('Ki Young Ju')
    expect(view.host.textContent).toContain('@ki_young_ju')
    expect(view.host.textContent).toContain('CryptoQuant 创始人兼 CEO')
    expect(view.host.textContent).not.toContain('302505363')
    expect(view.host.querySelector('button[aria-label="编辑 @ki_young_ju"]')).not.toBeNull()
    expect(view.host.querySelector('button[aria-label="删除 @ki_young_ju"]')).not.toBeNull()
    expect(view.host.querySelector('button[aria-label="X 博主白名单说明"]')).not.toBeNull()
    expect(buttonByText(view.host, '取消更改')).toBeUndefined()
    expect(buttonByText(view.host, '保存')).toBeUndefined()
    expect(pane.current?.dirty).toBe(false)
    expect(pane.current?.save).toBeUndefined()
  })

  it('添加：本地校验后解析成功立即保存；保存成功清空输入并提示；无保存栏', async () => {
    const { view, calls, pane } = await mount()
    const addInput = inputByAria(view.host, 'X 用户名')
    await click(buttonByText(view.host, '添加'))
    expect(view.host.textContent).toContain('请输入 X 用户名。')
    await setInput(addInput, 'bad name')
    await click(buttonByText(view.host, '添加'))
    expect(view.host.textContent).toContain('X 用户名只能包含字母、数字和下划线，最长 15 位。')
    await setInput(addInput, 'embercn')
    await click(buttonByText(view.host, '添加'))
    expect(view.host.textContent).toContain('这个 X 用户已经在名单里。')
    expect(calls.filter((call) => call.method === 'intelligence.resolveXBloggerAccount')).toHaveLength(0)
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(0)

    await setInput(addInput, '@new_user')
    await click(buttonByText(view.host, '添加'))
    await settle(view)
    expect(calls.filter((call) => call.method === 'intelligence.resolveXBloggerAccount'))
      .toEqual([{ method: 'intelligence.resolveXBloggerAccount', payload: { handle: 'new_user' } }])
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect(view.host.textContent).toContain('Name new_user')
    expect(view.host.querySelector('.xwl-count')?.textContent).toBe('3')
    expect(view.host.textContent).toContain('已保存，下一轮采集生效。')
    expect((inputByAria(view.host, 'X 用户名')).value).toBe('')
    expect(pane.current?.dirty).toBe(false)
    expect(pane.current?.save).toBeUndefined()
  })

  it('解析失败：not-found 与 unavailable 分开；unavailable 可重试；失败不保存', async () => {
    const { view, calls, pane } = await mount(VIEW, {
      resolve: (handle) => handle === 'nobody' ? { state: 'not-found' } : { state: 'unavailable' }
    })
    const addInput = inputByAria(view.host, 'X 用户名')
    await setInput(addInput, 'nobody')
    await click(buttonByText(view.host, '添加'))
    await settle(view)
    expect(view.host.textContent).toContain('没有查到该 X 用户，请检查用户名。')
    expect(view.host.textContent).not.toContain('暂时查不到')
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(0)

    await setInput(addInput, 'flaky')
    await click(buttonByText(view.host, '添加'))
    await settle(view)
    expect(view.host.textContent).toContain('暂时查不到该 X 用户，请稍后重试。')
    expect(buttonByText(view.host, '重试')).toBeDefined()
    await click(buttonByText(view.host, '重试'))
    await settle(view)
    expect(calls.filter((call) => call.method === 'intelligence.resolveXBloggerAccount')).toHaveLength(3)
    expect(view.host.textContent).toContain('暂时查不到该 X 用户，请稍后重试。')
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(0)
    expect(pane.current?.dirty).toBe(false)
  })

  it('行内编辑：重新解析并立即保存替换该行，清空旧描述；取消恢复原值', async () => {
    const { view, calls } = await mount(VIEW, {
      resolve: () => ({ state: 'ok', account: A('999', 'renamed', 'Renamed') })
    })
    await click(view.host.querySelector('button[aria-label="编辑 @ki_young_ju"]'))
    const editInput = inputByAria(view.host, '修改 @ki_young_ju 的用户名')
    expect(editInput.value).toBe('@ki_young_ju')
    await setInput(editInput, 'renamed')
    await click(view.host.querySelector('button[aria-label="确认修改 @ki_young_ju"]'))
    await settle(view)
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect(view.host.textContent).toContain('Renamed')
    expect(view.host.textContent).toContain('@renamed')
    expect(view.host.textContent).not.toContain('Ki Young Ju')
    expect(view.host.textContent).not.toContain('CryptoQuant 创始人兼 CEO')

    await click(view.host.querySelector('button[aria-label="编辑 @EmberCN"]'))
    const cancelInput = inputByAria(view.host, '修改 @EmberCN 的用户名')
    await setInput(cancelInput, 'whatever')
    await click(view.host.querySelector('button[aria-label="取消修改 @EmberCN"]'))
    expect(view.host.textContent).toContain('@EmberCN')
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
  })

  it('删除即时保存；至少 1 条：删最后一条只提示不保存；超过 20 条可保存（无上限）', async () => {
    const { view, calls } = await mount(VIEW)
    await click(view.host.querySelector('button[aria-label="删除 @ki_young_ju"]'))
    await settle(view)
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect((calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')[0]!.payload as { accounts: unknown[] }).accounts)
      .toHaveLength(1)
    expect(view.host.querySelector('.xwl-count')?.textContent).toBe('1')
    await click(view.host.querySelector('button[aria-label="删除 @EmberCN"]'))
    await settle(view)
    expect(view.host.textContent).toContain('至少保留 1 个博主才能保存。')
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect(view.host.querySelector('.xwl-count')?.textContent).toBe('1')

    const twenty: XBloggerWhitelistAccount[] = Array.from({ length: 20 }, (_, index) => A(`id-${index}`, `user_${index}`))
    await harness?.unmount()
    const second = await mount({ accounts: twenty, isDefault: false, defaults: DEFAULTS })
    await setInput(inputByAria(second.view.host, 'X 用户名'), 'another_user')
    await click(buttonByText(second.view.host, '添加'))
    await settle(second.view)
    expect(second.calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect(second.view.host.querySelector('.xwl-count')?.textContent).toBe('21')
    expect(second.view.host.textContent).toContain('another_user')
  })

  it('恢复默认：二次确认后立即保存，不需再点保存；取消不改不保存', async () => {
    const modified: XBloggerWhitelistView = { accounts: [DEFAULTS[1]!], isDefault: false, defaults: DEFAULTS }
    const { view, calls } = await mount(modified)
    await click(buttonByText(view.host, '恢复默认名单'))
    expect(await view.waitForDialog()).not.toBeNull()
    expect(view.dialogText()).toContain('默认的 2 个博主')
    await view.clickDialogButton('恢复默认')
    await settle(view)
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect(view.host.querySelector('.xwl-count')?.textContent).toBe('2')
    expect(view.host.textContent).toContain('已保存，下一轮采集生效。')
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')[0]!.payload)
      .toEqual({ accounts: DEFAULTS })
  })

  it('保存失败：回滚到上一份已保存名单并在节内提示，不显示成功、不把失败草稿当有效名单', async () => {
    const { view, calls, pane } = await mount(VIEW, { failSave: true })
    await click(view.host.querySelector('button[aria-label="删除 @ki_young_ju"]'))
    await settle(view)
    expect(calls.filter((call) => call.method === 'intelligence.saveXBloggerWhitelist')).toHaveLength(1)
    expect(view.host.textContent).toContain('名单没有保存成功，请重试。')
    expect(view.host.textContent).not.toContain('已保存，下一轮采集生效。')
    expect(view.host.textContent).toContain('@ki_young_ju')
    expect(view.host.querySelector('.xwl-count')?.textContent).toBe('2')
    expect(pane.current?.dirty).toBe(false)
  })
})
