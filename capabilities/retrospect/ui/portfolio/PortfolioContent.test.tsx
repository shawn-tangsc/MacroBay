// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  registerSettingsHubHost,
  type SettingsHubOpenRequest
} from '@capabilities/settings-hub/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import { RETROSPECT_READ_METHODS } from '../../contracts/methods'
import * as retrospectUi from '../index'
import { PortfolioDrawer } from '../index'

const roots: Root[] = []
const disposers: Array<() => void> = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount())
  for (const dispose of disposers.splice(0)) dispose()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const READ_AT = '2026-12-23T02:00:00.000Z'

function slotOf(overrides: Readonly<Partial<ExchangeSlotView>> & Readonly<{ exchangeId: string }>): ExchangeSlotView {
  const hasCredentials = overrides.hasCredentials ?? false
  const exchangeId = overrides.exchangeId
  return {
    displayName: exchangeId === 'okx'
      ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' }
      : { 'zh-CN': '币安', 'en-US': 'Binance' },
    connectionId: hasCredentials ? `${exchangeId}-primary` : null,
    status: hasCredentials ? 'ready' : 'not-configured',
    enabled: false,
    hasCredentials,
    credentialFields: [],
    permissions: [],
    failureCode: null,
    writeFlags: [],
    syncPolicy: null,
    effectivePolicy: 'balanced',
    tradeSyncEnabled: false,
    lastTestAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastSnapshotAt: null,
    lastResyncAt: null,
    ...overrides,
    exchangeId
  }
}

function stateOf(slots: readonly ExchangeSlotView[]): RetrospectStateView {
  return { syncDefaults: { policy: 'balanced' }, slots, readAt: READ_AT }
}

function stubGetState(state: RetrospectStateView | (() => Promise<RetrospectStateView>)): { calls: string[] } {
  const calls: string[] = []
  vi.stubGlobal('platform', {
    products: {
      invoke: vi.fn(async (_productId: string, method: string) => {
        calls.push(method)
        if (method !== RETROSPECT_READ_METHODS.getState) throw new Error(`unexpected method ${method}`)
        return typeof state === 'function' ? state() : state
      })
    }
  })
  return { calls }
}

function captureSettings(): SettingsHubOpenRequest[] {
  const requests: SettingsHubOpenRequest[] = []
  const dispose = registerSettingsHubHost((request) => {
    requests.push(request)
    return true
  })
  disposers.push(dispose)
  return requests
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
}

async function mount(element: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <ShellLanguageProvider language="zh-CN">
        <ShellTimeZoneProvider timeZone="Asia/Shanghai">
          {element}
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  return host
}

function buttonByText(host: ParentNode, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === text)
  if (button === undefined) throw new Error(`button not found: ${text}`)
  return button
}

describe('午马驾驶舱抽屉（首页节点 / 殿里 / 顶部按钮同一只）', () => {
  it('无连接：抽屉显示首次空态，不自动跳设置；CTA 走 N2 helper 定位首个未配置连接；可见标题为 h2', async () => {
    const state = stateOf([slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })])
    stubGetState(state)
    const requests = captureSettings()
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('还没有连接交易所账户。') ?? false)
    expect(requests).toHaveLength(0)
    expect(host.querySelector('h2')?.textContent).toBe('午马 · 持仓复盘')
    expect(host.querySelector('h1')).toBeNull()
    expect(host.querySelector('[data-side-drawer]')).not.toBeNull()
    expect(host.querySelector('[aria-label="关闭抽屉"]')).not.toBeNull()
    expect(host.textContent).toContain('只读账户 · 未连接')
    expect(host.textContent).toContain('连接后，这里会显示你的持仓、交易和复盘。')
    expect(host.textContent).toContain('只读连接 · 不会下单、撤单或转账')
    expect(host.textContent).not.toContain('当前没有持仓。')
    expect(host.textContent).not.toContain('BTC')
    expect(host.textContent).not.toContain('0.00')
    await act(async () => buttonByText(host, '连接交易所账户').click())
    expect(requests).toEqual([{ entry: 'module:retrospect', settingId: 'exchange-connections', focusTarget: 'binance' }])
  })

  it('已配置未同步：显示未同步态，不写 0/示例；齿轮按钮去设置面并定位已配置连接', async () => {
    const state = stateOf([
      slotOf({ exchangeId: 'binance' }),
      slotOf({ exchangeId: 'okx', hasCredentials: true, status: 'ready', enabled: true })
    ])
    stubGetState(state)
    const requests = captureSettings()
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.textContent?.includes('还没有成功同步') ?? false)
    expect(host.textContent).toContain('只读账户 · OKX（欧易）')
    expect(host.textContent).toContain('配置好连接并启用后，同步一次账户数据，这里会显示持仓。')
    expect(host.textContent).not.toContain('当前没有持仓。')
    expect(host.textContent).not.toContain('BTC')
    expect(host.textContent).not.toContain('0.00')
    const gear = host.querySelector<HTMLButtonElement>('button[aria-label="交易所账户与同步"]')!
    await act(async () => gear.click())
    expect(requests).toEqual([{
      entry: 'module:retrospect',
      settingId: 'exchange-connections',
      focusTarget: 'okx-primary'
    }])
  })

  it('关闭回调生效；隐藏页已退役：ui 入口不再导出 PortfolioPage，抽屉是唯一外壳', async () => {
    expect('PortfolioPage' in retrospectUi).toBe(false)
    expect('PortfolioDrawer' in retrospectUi).toBe(true)
    expect('PortfolioContent' in retrospectUi).toBe(true)
    const state = stateOf([slotOf({ exchangeId: 'binance' })])
    stubGetState(state)
    const requests = captureSettings()
    const onClose = vi.fn()
    const host = await mount(<PortfolioDrawer onClose={onClose} />)
    await waitFor(() => host.textContent?.includes('还没有连接交易所账户。') ?? false)
    expect(host.querySelector('.retrospect-portfolio__content')).not.toBeNull()
    expect(requests).toHaveLength(0)
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="关闭抽屉"]')!.click())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('读取连接状态失败：错误态可重试，不画成无连接空态', async () => {
    let attempts = 0
    const state = stateOf([slotOf({ exchangeId: 'binance' }), slotOf({ exchangeId: 'okx' })])
    stubGetState(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('state unreadable')
      return state
    })
    const host = await mount(<PortfolioDrawer onClose={() => undefined} />)
    await waitFor(() => host.querySelector('[data-state="error"]') !== null)
    expect(host.textContent).not.toContain('还没有连接交易所账户。')
    await act(async () => buttonByText(host, '重试').click())
    await flush()
    await waitFor(() => host.textContent?.includes('还没有连接交易所账户。') ?? false)
    expect(attempts).toBe(2)
  })
})
