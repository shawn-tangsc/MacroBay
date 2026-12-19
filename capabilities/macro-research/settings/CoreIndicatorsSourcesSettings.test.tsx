// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { MACRO_INDICATOR_GROUPS } from '@capabilities/event-watch/browser'

import { CoreIndicatorsSourcesSettings } from './CoreIndicatorsSourcesSettings'

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Call = Readonly<{ method: string; payload: unknown }>

function settingsView(): unknown {
  return {
    groups: [{
      category: 'macro',
      providers: [{
        providerId: 'narwhal', displayName: 'Narwhal 经济数据', credential: 'api-key', healthMarker: 'none',
        sources: [{
          sourceId: 'macro-calendar-narwhal-economic-data', providerId: 'narwhal', enabled: true, visibility: 'visible',
          collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy', healthMarker: 'none'
        }]
      }, {
        providerId: 'fred', displayName: 'FRED', credential: 'api-key', healthMarker: 'none',
        sources: [{
          sourceId: 'fred-rates-liquidity', providerId: 'fred', enabled: true, visibility: 'visible',
          collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy', healthMarker: 'none'
        }]
      }, {
        providerId: 'bls', displayName: '[secret]', credential: 'none', healthMarker: 'none',
        sources: [{
          sourceId: 'macro-calendar-bls', providerId: 'bls', enabled: true, visibility: 'visible',
          collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy', healthMarker: 'none'
        }]
      }]
    }],
    counts: { total: 3, enabled: 3, pending: 0, failed: 0 }
  }
}

function stubBridge(options: Readonly<{ disabled?: Record<string, boolean> }> = {}): { calls: Call[] } {
  const calls: Call[] = []
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    if (method === 'intelligenceSources.getSettingsView') return settingsView()
    if (method === 'intelligenceSources.listProfiles') return []
    if (method === 'intelligence.coreIndicatorSources.read') return options.disabled ?? {}
    if (method === 'intelligence.coreIndicatorSources.set') return undefined
    if (method === 'intelligence.readCellEnabled') return {}
    throw new Error(`unexpected method: ${method}`)
  })
  vi.stubGlobal('platform', {
    products: { invoke },
    jobs: { listSchedules: async () => [] }
  })
  return { calls }
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function mount(options: Parameters<typeof stubBridge>[0] = {}): Promise<{ host: HTMLElement; calls: Call[] }> {
  const { calls } = stubBridge(options)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <ShellLanguageProvider language="zh-CN">
        <ShellTimeZoneProvider timeZone="UTC">
          <CoreIndicatorsSourcesSettings />
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await flush()
  return { host, calls }
}

describe('macro-research 核心指标设置面（S7）', () => {
  it('三组 × 十二张卡、顺序与 MACRO_INDICATOR_GROUPS 一致，行来自 metricCatalog', async () => {
    const { host } = await mount()
    const groups = [...host.querySelectorAll<HTMLElement>('[data-core-indicator-group]')]
    expect(groups.map((group) => group.getAttribute('data-core-indicator-group')))
      .toEqual(MACRO_INDICATOR_GROUPS.map((group) => group.id))
    const cards = [...host.querySelectorAll<HTMLElement>('[data-core-indicator]')]
    expect(cards).toHaveLength(12)
    for (const card of cards) {
      expect(card.querySelector('.business-cell__title')?.textContent?.trim()).not.toBe('')
    }
    const cpi = host.querySelector<HTMLElement>('[data-core-indicator="US.CPI.NSA.YOY"]')!
    expect(cpi.textContent).toContain('CPI 年率')
    expect(cpi.textContent).toContain('Narwhal 经济数据')
  })

  it('缺偏好 = 开；关一个指标的一个源写同一 preferenceKey 与 payload', async () => {
    const { host, calls } = await mount()
    const row = host.querySelector<HTMLElement>('[data-cell-id="US.CPI.NSA.YOY|narwhal"]')!
    expect(row.querySelector<HTMLElement>('.ant-switch')?.getAttribute('aria-checked')).toBe('true')
    await act(async () => row.querySelector<HTMLElement>('.ant-switch')!.click())
    await flush()
    expect(calls.filter((call) => call.method === 'intelligence.coreIndicatorSources.set'))
      .toEqual([{ method: 'intelligence.coreIndicatorSources.set', payload: { preferenceKey: 'US.CPI.NSA.YOY|narwhal', enabled: false } }])
  })

  it('读回的显式关闭按关显示；腿全关写「所有源已关闭」而不是「暂无数据」', async () => {
    const { host } = await mount({
      disabled: {
        'US.CPI.NSA.YOY|narwhal': true,
        'US.CPI.NSA.YOY|fred-rates-liquidity': true,
        'US.CPI.NSA.YOY|bls': true
      }
    })
    const row = host.querySelector<HTMLElement>('[data-cell-id="US.CPI.NSA.YOY|narwhal"]')!
    expect(row.querySelector<HTMLElement>('.ant-switch')?.getAttribute('aria-checked')).toBe('false')
    const card = host.querySelector<HTMLElement>('[data-core-indicator="US.CPI.NSA.YOY"]')!
    expect(card.textContent).toContain('所有源已关闭（你可调整）')
  })
})
