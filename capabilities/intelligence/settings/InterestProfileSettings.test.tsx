// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import { InterestProfileSettings } from './InterestProfileSettings'

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Call = Readonly<{ method: string; payload: unknown }>
type Profile = { topics: string[]; threshold: number; enabled: boolean; updatedAt: string }

function stubBridge(
  initial: Profile,
  options: Readonly<{ failSave?: boolean; failRead?: boolean }> = {}
): { calls: Call[]; state: { profile: Profile } } {
  const calls: Call[] = []
  const state = { profile: { ...initial } }
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    if (method === 'intelligence.getNewsInterestProfile') {
      if (options.failRead === true) throw new Error('read failed')
      return state.profile
    }
    if (method === 'intelligence.saveNewsInterestProfile') {
      if (options.failSave === true) throw new Error('save failed')
      const patch = payload as { topics: string; threshold?: number }
      const topics = [...new Set(patch.topics.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean))]
      state.profile = {
        topics,
        threshold: patch.threshold ?? state.profile.threshold,
        enabled: topics.length > 0,
        updatedAt: 'saved'
      }
      return state.profile
    }
    throw new Error(`unexpected method: ${method}`)
  })
  vi.stubGlobal('platform', { products: { invoke } })
  return { calls, state }
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function mount(
  initial: Profile = { topics: [], threshold: 5, enabled: false, updatedAt: '' },
  options: Readonly<{ failSave?: boolean; failRead?: boolean; language?: 'zh-CN' | 'en-US' }> = {}
): Promise<{ host: HTMLElement; calls: Call[]; state: { profile: Profile } }> {
  const { calls, state } = stubBridge(initial, options)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <ShellLanguageProvider language={options.language ?? 'zh-CN'}>
        <InterestProfileSettings />
      </ShellLanguageProvider>
    )
  })
  await flush()
  return { host, calls, state }
}

function setValue(element: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')!.set!
  setter.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

async function typeInto(host: HTMLElement, selector: string, value: string): Promise<void> {
  const element = host.querySelector<HTMLTextAreaElement | HTMLInputElement>(selector)
  if (element === null) throw new Error(`field not found: ${selector}`)
  await act(async () => { setValue(element, value) })
}

async function blurField(host: HTMLElement, selector: string): Promise<void> {
  const element = host.querySelector<HTMLTextAreaElement | HTMLInputElement>(selector)
  if (element === null) throw new Error(`field not found: ${selector}`)
  await act(async () => { element.dispatchEvent(new FocusEvent('focusout', { bubbles: true })) })
  await flush()
}

const TOPICS = 'textarea.interest-topics-input'
const THRESHOLD = 'input.interest-threshold-input'
const SAVE = 'intelligence.saveNewsInterestProfile'

describe('情报黑市设置 · 关注方向', () => {
  it('空画像：默认关闭，门槛行不渲染，计数 0/500 与 0/20，ⓘ 可访问名用 infoAria', async () => {
    const { host, calls } = await mount()
    expect(host.querySelector('h3')?.textContent).toContain('关注方向')
    expect(host.querySelector(TOPICS)?.getAttribute('placeholder')).toBe('一行一个方向，例如：BTC、以太坊生态、美联储利率、ETF 资金流')
    expect(host.querySelector('.interest-field-meta')?.textContent).toBe('0/500 字符 · 0/20 方向')
    expect(host.querySelector(THRESHOLD)).toBeNull()
    expect(host.querySelector('button[aria-label="关注方向说明"]')).not.toBeNull()
    expect(host.textContent).not.toContain('已启用')
    expect(host.textContent).not.toContain('已保存')
    expect(calls.map((call) => call.method)).toEqual(['intelligence.getNewsInterestProfile'])
  })

  it('已填画像：回显方向与门槛，计数按去重后的方向数', async () => {
    const { host } = await mount({ topics: ['BTC', '美联储'], threshold: 7, enabled: true, updatedAt: 't' })
    expect((host.querySelector(TOPICS) as HTMLTextAreaElement).value).toBe('BTC\n美联储')
    expect((host.querySelector(THRESHOLD) as HTMLInputElement).value).toBe('7')
    expect(host.querySelector('.interest-field-meta')?.textContent).toBe('7/500 字符 · 2/20 方向')
    expect(host.querySelector('.interest-field-error')).toBeNull()
  })

  it('失焦即时保存方向与门槛；保存成功不显示「已保存」', async () => {
    const { host, calls, state } = await mount()
    await typeInto(host, TOPICS, 'BTC\nETF')
    expect((host.querySelector(THRESHOLD) as HTMLInputElement).value).toBe('5')
    await blurField(host, TOPICS)
    expect(calls.filter((call) => call.method === SAVE)).toEqual([
      { method: SAVE, payload: { topics: 'BTC\nETF', threshold: 5 } }
    ])
    expect(state.profile).toMatchObject({ topics: ['BTC', 'ETF'], threshold: 5, enabled: true })
    await typeInto(host, THRESHOLD, '8')
    await blurField(host, THRESHOLD)
    expect(calls.filter((call) => call.method === SAVE).at(-1)).toEqual({
      method: SAVE, payload: { topics: 'BTC\nETF', threshold: 8 }
    })
    expect(host.textContent).not.toContain('已保存')
  })

  it('超过 20 个方向：框下校验、计数 21/20、不保存', async () => {
    const { host, calls } = await mount()
    const tooMany = Array.from({ length: 21 }, (_, index) => `方向${index + 1}`).join('\n')
    await typeInto(host, TOPICS, tooMany)
    const textarea = host.querySelector(TOPICS) as HTMLTextAreaElement
    expect(host.querySelector('.interest-field-meta')?.textContent).toBe(`${tooMany.length}/500 字符 · 21/20 方向`)
    const error = host.querySelector('.interest-field-error')
    expect(error?.textContent).toBe('最多 20 个方向，请合并或删掉多余的。')
    expect(textarea.getAttribute('aria-invalid')).toBe('true')
    expect(textarea.getAttribute('aria-describedby')).toBe(error?.getAttribute('id'))
    await blurField(host, TOPICS)
    expect(calls.filter((call) => call.method === SAVE)).toEqual([])
    expect((host.querySelector(TOPICS) as HTMLTextAreaElement).value).toBe(tooMany)
  })

  it('门槛非法（空/非整数/越界）：行内校验、不保存；改回合法才保存', async () => {
    const { host, calls } = await mount({ topics: ['BTC'], threshold: 5, enabled: true, updatedAt: 't' })
    for (const invalid of ['0', '11', '5.5', '']) {
      await typeInto(host, THRESHOLD, invalid)
      const input = host.querySelector(THRESHOLD) as HTMLInputElement
      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(host.querySelector('.interest-field-error')?.textContent).toBe('请输入 1–10 的整数。')
      await blurField(host, THRESHOLD)
      expect((host.querySelector(THRESHOLD) as HTMLInputElement).value).toBe(invalid)
    }
    expect(calls.filter((call) => call.method === SAVE)).toEqual([])
    await typeInto(host, THRESHOLD, '7')
    expect(host.querySelector('.interest-field-error')).toBeNull()
    await blurField(host, THRESHOLD)
    expect(calls.filter((call) => call.method === SAVE)).toEqual([
      { method: SAVE, payload: { topics: 'BTC', threshold: 7 } }
    ])
  })

  it('保存失败：区块下提示、保留输入，下一次失焦重试', async () => {
    const { host, calls } = await mount({ topics: ['BTC'], threshold: 5, enabled: true, updatedAt: 't' }, { failSave: true })
    await typeInto(host, TOPICS, 'BTC\nETF')
    await blurField(host, TOPICS)
    expect(host.querySelector('.interest-save-failure')?.textContent).toBe('保存失败，请重试。')
    expect((host.querySelector(TOPICS) as HTMLTextAreaElement).value).toBe('BTC\nETF')
    await blurField(host, TOPICS)
    expect(calls.filter((call) => call.method === SAVE)).toHaveLength(2)
  })

  it('清空方向即关闭：门槛行隐藏、校验清除；保存保留已存门槛，再次填写沿用', async () => {
    const { host, calls } = await mount({ topics: ['BTC'], threshold: 7, enabled: true, updatedAt: 't' })
    await typeInto(host, THRESHOLD, '0')
    expect(host.querySelector('.interest-field-error')).not.toBeNull()
    await typeInto(host, TOPICS, '')
    expect(host.querySelector(THRESHOLD)).toBeNull()
    expect(host.querySelector('.interest-field-error')).toBeNull()
    await blurField(host, TOPICS)
    expect(calls.filter((call) => call.method === SAVE)).toEqual([
      { method: SAVE, payload: { topics: '', threshold: 7 } }
    ])
    await typeInto(host, TOPICS, 'ETH')
    expect((host.querySelector(THRESHOLD) as HTMLInputElement).value).toBe('7')
  })

  it('英文界面用终审英文文案', async () => {
    const { host } = await mount(undefined, { language: 'en-US' })
    expect(host.querySelector('h3')?.textContent).toContain('Topics you follow')
    expect(host.querySelector('label')?.textContent).toBe('Topics I follow')
    expect(host.querySelector('.interest-field-meta')?.textContent).toBe('0/500 characters · 0/20 topics')
    expect(host.querySelector('button[aria-label="About topics you follow"]')).not.toBeNull()
  })

  it('读取失败：平台错误态 + 重试按钮；重试可恢复', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    let fail = true
    vi.stubGlobal('platform', {
      products: {
        invoke: vi.fn(async (_productId: string, method: string) => {
          if (method === 'intelligence.getNewsInterestProfile' && fail) throw new Error('read failed')
          if (method === 'intelligence.getNewsInterestProfile') {
            return { topics: ['BTC'], threshold: 5, enabled: true, updatedAt: 't' }
          }
          throw new Error(`unexpected method: ${method}`)
        })
      }
    })
    await act(async () => {
      root!.render(
        <ShellLanguageProvider language="zh-CN">
          <InterestProfileSettings />
        </ShellLanguageProvider>
      )
    })
    await flush()
    expect(host.querySelector('[data-state]')?.getAttribute('data-state')).toBe('error')
    // 读失败不画成空表单：没有文本框、没有默认关闭的错觉。
    expect(host.querySelector(TOPICS)).toBeNull()
    fail = false
    await act(async () => {
      const retry = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('重试'))
      retry?.click()
    })
    await flush()
    expect((host.querySelector(TOPICS) as HTMLTextAreaElement).value).toBe('BTC')
  })
})
