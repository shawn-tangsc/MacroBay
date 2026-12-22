// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { MacroSourceCellsSettings } from './MacroSourceCellsSettings'
import {
  MACRO_SOURCE_CELL_GROUPS,
  MACRO_SOURCE_CELL_SOURCE,
  macroSourceCellIdOf
} from './macroSourceCellsModel'

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Call = Readonly<{ method: string; payload: unknown }>

const PROFILES = [{
  profileId: 'profile-fred', sourceId: 'fred-rates-liquidity', enabled: true,
  collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
  retentionMode: 'compact', autoReplayAfterParserUpgrade: false, updatedAt: '2026-12-19T00:00:00.000Z'
}]

function settingsView(): unknown {
  return {
    groups: [{
      category: 'macro',
      providers: [{
        providerId: 'policy-path', displayName: 'FOMC 决议市场', credential: 'none', healthMarker: 'none',
        sources: [{
          sourceId: 'policy-path-market', providerId: 'policy-path', enabled: true, visibility: 'visible',
          collection: 'none', collectionOwner: 'product', healthState: 'off', healthMarker: 'none'
        }]
      }, {
        providerId: 'fred', displayName: 'FRED', credential: 'api-key', healthMarker: 'none',
        sources: [{
          sourceId: 'fred-rates-liquidity', providerId: 'fred', enabled: true, visibility: 'visible',
          collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy', healthMarker: 'none'
        }]
      }]
    }],
    counts: { total: 2, enabled: 2, pending: 0, failed: 0 }
  }
}

function stubBridge(options: Readonly<{ cellEnabled?: Record<string, boolean> }> = {}): { calls: Call[] } {
  const calls: Call[] = []
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    if (method === 'intelligenceSources.getSettingsView') return settingsView()
    if (method === 'intelligenceSources.listProfiles') return PROFILES
    if (method === 'intelligence.coreIndicatorSources.read') return {}
    if (method === 'intelligence.readCellEnabled') return options.cellEnabled ?? {}
    if (method === 'intelligence.setCellEnabled' || method === 'intelligence.setCellSelection') return undefined
    if (method === 'intelligenceSources.saveProfile') {
      const input = payload as Record<string, unknown>
      return { profile: { profileId: `profile-${String(input.sourceId)}`, enabled: true, updatedAt: '2026-12-19T01:00:00.000Z', ...input } }
    }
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

async function mount(language: 'zh-CN' | 'en-US' = 'zh-CN', options: Parameters<typeof stubBridge>[0] = {}): Promise<{
  host: HTMLElement
  calls: Call[]
}> {
  const { calls } = stubBridge(options)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <ShellLanguageProvider language={language}>
        <ShellTimeZoneProvider timeZone="UTC">
          <MacroSourceCellsSettings />
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await flush()
  return { host, calls }
}

describe('macro-research 源项格设置面（S7）', () => {
  it('模型：两格分别归 policy-path 与 quotes，格 id 与旧表逐字不变', () => {
    expect(MACRO_SOURCE_CELL_GROUPS.map((group) => group.id)).toEqual(['policy-path', 'quotes'])
    expect(MACRO_SOURCE_CELL_GROUPS.flatMap((group) =>
      group.cells.map((cell) => macroSourceCellIdOf(group.id, cell)))).toEqual([
      'policy-path:probability', 'quotes:ust10y'
    ])
    expect(MACRO_SOURCE_CELL_SOURCE).toEqual({
      'policy-path:probability': 'policy-path-market',
      'quotes:ust10y': 'fred-rates-liquidity'
    })
  })

  it('渲染出两张卡：政策路径 / 市场状态，格名与源名与旧屏逐字一致', async () => {
    const { host } = await mount()
    const titles = [...host.querySelectorAll<HTMLElement>('[data-business-card]')]
    expect(titles.map((card) => card.getAttribute('data-business-card'))).toEqual(['policy-path', 'quotes'])
    expect(titles.map((card) => card.querySelector('.business-card__title')?.textContent))
      .toEqual(['政策路径', '市场状态'])
    const rows = [...host.querySelectorAll<HTMLElement>('[data-business-row]')]
    expect(rows.map((node) => node.getAttribute('data-cell-id'))).toEqual([
      'policy-path:probability', 'quotes:ust10y'
    ])
    expect(rows.map((node) => node.textContent)).toEqual([
      expect.stringContaining('FOMC 决议市场'),
      expect.stringContaining('美债利率与流动性')
    ])
    expect(rows.every((node) => node.getAttribute('data-cell-enabled') === 'true')).toBe(true)
  })

  it('关一格写 setCellEnabled；开一格同时写 setCellSelection（载荷与旧屏相同）', async () => {
    const { host, calls } = await mount('zh-CN', { cellEnabled: { 'quotes:ust10y': false } })
    const quoteRow = host.querySelector<HTMLElement>('[data-cell-id="quotes:ust10y"]')!
    expect(quoteRow.getAttribute('data-cell-enabled')).toBe('false')
    // 开格：写 true + 选中该源
    await act(async () => quoteRow.querySelector<HTMLElement>('.ant-switch')!.click())
    await flush()
    expect(calls.filter((call) => call.method === 'intelligence.setCellEnabled'))
      .toEqual([{ method: 'intelligence.setCellEnabled', payload: { cellId: 'quotes:ust10y', enabled: true } }])
    expect(calls.filter((call) => call.method === 'intelligence.setCellSelection'))
      .toEqual([{ method: 'intelligence.setCellSelection', payload: { cellId: 'quotes:ust10y', sourceId: 'fred-rates-liquidity' } }])
    // 关格：只写 false
    await act(async () => host.querySelector<HTMLElement>('[data-cell-id="quotes:ust10y"] .ant-switch')!.click())
    await flush()
    expect(calls.filter((call) => call.method === 'intelligence.setCellEnabled').at(-1))
      .toEqual({ method: 'intelligence.setCellEnabled', payload: { cellId: 'quotes:ust10y', enabled: false } })
  })

  it('policy-path-market 无通用采集器 → 频率行写内置频率，不画假下拉', async () => {
    const { host } = await mount()
    const row = host.querySelector<HTMLElement>('[data-cell-id="policy-path:probability"]')!
    expect(row.querySelector('[data-preset-builtin="true"]')?.textContent).toContain('内置频率')
    expect(row.querySelector('[data-preset-row] select, [data-preset-row] [role="combobox"]')).toBeNull()
  })
})
