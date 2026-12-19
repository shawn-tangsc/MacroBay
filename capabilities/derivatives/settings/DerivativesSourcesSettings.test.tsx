// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { toSaveProfileInput } from '@capabilities/data-sources/ui'
import type { IntelligenceSourceProfile } from '@capabilities/data-sources'
import { SettingsHubDrawer } from '@capabilities/settings-hub/ui'

import { DerivativesSourcesSettings } from './DerivativesSourcesSettings'
import type { DerivativesSettingsView } from './derivativesSettingsClient'

/**
 * settings-hub 挂载用例不走真实的 `@capabilities/derivatives/ui` 动态 import：
 * 冷模块图下那条懒加载实测要 5s 以上，按真实时间等待会让单跑变红。loader 直接返回
 * 本用例已经静态导入的真实组件（同一套组件与 DOM），组件的懒加载本身由生成装载表与
 * tsc 钉住。
 */
vi.mock('@capabilities/generated/capabilitySettingsLoaders', async () => {
  const { DerivativesSourcesSettings: Component } = await import('./DerivativesSourcesSettings')
  return {
    capabilitySettingsLoaders: {
      'derivatives/contract-sources': () => Promise.resolve(Component)
    }
  }
})

const BINANCE = 'binance-futures-positioning'
const RATIO = '0xrouter-futures-long-short-ratio'
const LIQUIDATION = '0xrouter-futures-liquidation-map'

const PROFILE: IntelligenceSourceProfile = {
  profileId: 'p-positioning',
  sourceId: BINANCE,
  enabled: true,
  collectionPreset: 'balanced',
  scopePolicy: 'watchlist-priority',
  rawArchiveEnabled: false,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: false,
  updatedAt: '2026-12-19T00:00:00.000Z'
}

const VIEW: DerivativesSettingsView = {
  groups: [{
    providers: [{
      sources: [
        { sourceId: BINANCE, enabled: true, collection: 'adapter', collectionOwner: 'adapter', visibility: 'visible' },
        { sourceId: RATIO, enabled: true, collection: 'none', collectionOwner: 'product', visibility: 'visible' },
        { sourceId: LIQUIDATION, enabled: true, collection: 'none', collectionOwner: 'product', visibility: 'visible' }
      ]
    }]
  }]
}

type InvokeCall = Readonly<{ productId: string; method: string; payload: unknown }>

type BridgeOptions = Readonly<{
  view?: DerivativesSettingsView
  profiles?: readonly IntelligenceSourceProfile[]
  cellEnabled?: Readonly<Record<string, boolean>>
  saveProfileRejects?: boolean
  sourceEnabled?: boolean
}>

function installBridge(options: BridgeOptions = {}) {
  const calls: InvokeCall[] = []
  const view: DerivativesSettingsView = options.view ?? (options.sourceEnabled === false
    ? {
      groups: [{
        providers: [{
          sources: VIEW.groups[0]!.providers[0]!.sources.map((source) =>
            source.sourceId === RATIO ? { ...source, enabled: false } : source)
        }]
      }]
    }
    : VIEW)
  const profiles = options.profiles ?? [PROFILE]
  const invoke = vi.fn(async (productId: string, method: string, payload?: unknown) => {
    calls.push({ productId, method, payload })
    switch (method) {
      case 'intelligence.readCellEnabled':
        return { ...(options.cellEnabled ?? {}) }
      case 'intelligenceSources.getSettingsView':
        return view
      case 'intelligenceSources.listProfiles':
        return [...profiles]
      case 'intelligenceSources.saveProfile': {
        if (options.saveProfileRejects === true) throw new Error('save-failed')
        const input = payload as { sourceId: string; collectionPreset: IntelligenceSourceProfile['collectionPreset'] }
        const current = profiles.find((profile) => profile.sourceId === input.sourceId)!
        return { profile: { ...current, ...input } }
      }
      case 'intelligence.setCellEnabled':
      case 'intelligence.setCellSelection':
        return undefined
      default:
        throw new Error(`unexpected method: ${method}`)
    }
  })
  const listSchedules = vi.fn(async () => [{
    id: 'market-intelligence.collect:binance-futures-positioning',
    trigger: { kind: 'interval', intervalMs: 600_000 },
    nextRunAt: '2026-12-19T01:00:00.000Z',
    lastRunAt: '2026-12-19T00:50:00.000Z',
    lastRunStatus: 'succeeded'
  }])
  const scope = globalThis as unknown as { window?: { platform?: unknown } }
  scope.window = scope.window ?? {}
  scope.window.platform = { products: { invoke }, jobs: { listSchedules } }
  return { calls, invoke, listSchedules }
}

let root: Root | undefined

beforeEach(() => {
  document.body.replaceChildren()
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  delete (globalThis as unknown as { window?: { platform?: unknown } }).window?.platform
})

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function render(
  options: BridgeOptions = {},
  props: Readonly<{ language?: 'zh-CN' | 'en-US'; onOpenSourceConfig?: (sourceId: string) => void }> = {}
): Promise<{ host: HTMLElement; calls: InvokeCall[] }> {
  const bridge = installBridge(options)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellLanguageProvider, {
      language: props.language ?? 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(DerivativesSourcesSettings, {
          ...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig })
        })
      })
    }))
  })
  await flush()
  return { host, calls: bridge.calls }
}

const cellIds = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>('[data-cell-id]')].map((node) => node.getAttribute('data-cell-id') ?? '')

const callsOf = (calls: readonly InvokeCall[], method: string): unknown[] =>
  calls.filter((call) => call.method === method).map((call) => call.payload)

describe('derivatives 设置：positioning 四格 + quotes 的 BTC/ETH/纳指三格', () => {
  it('renders the seven cells with the old cell ids, titles and source names', async () => {
    const { host } = await render()
    expect([...host.querySelectorAll<HTMLElement>('[data-business-card]')].map((node) => node.getAttribute('data-business-card')))
      .toEqual(['positioning', 'quotes'])
    const content = host.querySelector<HTMLElement>('.intelligence-detail-scroll > .business-settings__content[data-business-content="dashboard"]')
    const heading = content?.querySelector<HTMLElement>(':scope > h3.intelligence-section-title')
    expect(heading?.textContent).toBe('看板')
    expect(heading?.nextElementSibling?.className).toBe('business-module-grid')
    expect([...host.querySelectorAll<HTMLElement>('.business-card__title')].map((node) => node.textContent))
      .toEqual(['永续持仓与资金费率', '市场状态'])
    expect([...host.querySelectorAll<HTMLElement>('.business-cell__title')].map((node) => node.textContent))
      .toEqual(['永续持仓名义额', '资金费率', '多空比', '清算地图', 'BTC', 'ETH', '纳指'])
    expect(cellIds(host)).toEqual([
      'positioning:oi', 'positioning:funding', 'positioning:多空比', 'positioning:清算地图',
      'quotes:btc', 'quotes:eth', 'quotes:ndx'
    ])
    expect([...host.querySelectorAll<HTMLElement>('.business-card__label')].map((node) => node.textContent)).toEqual([
      '币安合约持仓', '币安合约持仓', '合约多空比（0xRouter·备源）', '合约清算地图（0xRouter，估算）',
      '币安合约持仓', '币安合约持仓', '币安合约持仓'
    ])
    expect(host.textContent ?? '').not.toContain(BINANCE)
    expect(host.textContent ?? '').not.toContain(RATIO)
    expect(host.textContent ?? '').not.toContain(LIQUIDATION)
  })

  it('keeps the on-demand cells read-only and the six preset rows on the same template keys', async () => {
    const { host } = await render()
    const onDemand = [...host.querySelectorAll<HTMLElement>('[data-preset-on-demand="true"]')]
    expect(onDemand).toHaveLength(2)
    for (const row of onDemand) {
      expect(row.textContent).toContain('按需读取')
      expect(row.querySelectorAll('select, [role="combobox"], [role="switch"], input')).toHaveLength(0)
    }
    const presets = [...host.querySelectorAll<HTMLElement>(`[data-preset-row="${BINANCE}"]:not([data-preset-on-demand])`)]
    expect(presets).toHaveLength(5)
    for (const row of presets) {
      expect(row.getAttribute('data-setting-key')).toBe(`setting:sources.collection-preset@${BINANCE}`)
      expect(row.getAttribute('data-setting-template')).toBe('setting:sources.collection-preset@<sourceId>')
      expect(row.textContent).toContain('频率')
    }
    expect(host.querySelector<HTMLElement>('[data-business-row] [data-preset-row] .ant-select-selection-item')?.textContent)
      .toBe('均衡')
  })

  it('writes the same cell payloads: disable writes only the cell, enable also selects its source', async () => {
    const { host, calls } = await render({ cellEnabled: { 'positioning:多空比': false } })
    const ratioSwitch = host.querySelector<HTMLElement>('[data-cell-id="positioning:多空比"] [role="switch"]')!
    await act(async () => { ratioSwitch.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(callsOf(calls, 'intelligence.setCellEnabled')).toEqual([
      { cellId: 'positioning:多空比', enabled: true }
    ])
    expect(callsOf(calls, 'intelligence.setCellSelection')).toEqual([
      { cellId: 'positioning:多空比', sourceId: RATIO }
    ])

    const oiSwitch = host.querySelector<HTMLElement>('[data-cell-id="positioning:oi"] [role="switch"]')!
    await act(async () => { oiSwitch.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(callsOf(calls, 'intelligence.setCellEnabled')).toEqual([
      { cellId: 'positioning:多空比', enabled: true },
      { cellId: 'positioning:oi', enabled: false }
    ])
    expect(callsOf(calls, 'intelligence.setCellSelection')).toEqual([
      { cellId: 'positioning:多空比', sourceId: RATIO }
    ])
  })

  it('writes the full profile payload on preset change, same as the old screen', async () => {
    const { host, calls } = await render()
    const selector = host.querySelector<HTMLElement>('[data-cell-id="positioning:oi"] .ant-select-selector')!
    await act(async () => { selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === '高频')
    expect(option).toBeDefined()
    await act(async () => { option!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    const expected = toSaveProfileInput({ ...PROFILE, collectionPreset: 'frequent' })
    expect(callsOf(calls, 'intelligenceSources.saveProfile')).toEqual([expected])
  })

  it('rolls back a failed preset save, shows the same notice, and retries the same write', async () => {
    const { host, calls } = await render({ saveProfileRejects: true })
    const selector = host.querySelector<HTMLElement>('[data-cell-id="positioning:oi"] .ant-select-selector')!
    await act(async () => { selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === '高频')!
    await act(async () => { option.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(host.querySelector<HTMLElement>('[data-cell-id="positioning:oi"] .ant-select-selection-item')?.textContent)
      .toBe('均衡')
    expect(host.textContent).toContain('保存失败，请重试。')
    const retry = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === '重试')!
    await act(async () => { retry.click() })
    await flush()
    expect(callsOf(calls, 'intelligenceSources.saveProfile')).toHaveLength(2)
  })

  it('shows a disabled source as non-editable and lets the row open the source config', async () => {
    const onOpenSourceConfig = vi.fn()
    const { host } = await render({ sourceEnabled: false }, { onOpenSourceConfig })
    const row = host.querySelector<HTMLElement>('[data-cell-id="positioning:多空比"]')!
    expect(row.getAttribute('data-source-disabled')).toBe('true')
    expect(row.querySelector<HTMLElement>('[role="switch"]')?.getAttribute('aria-disabled')).toBe('true')
    await act(async () => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    expect(onOpenSourceConfig).toHaveBeenCalledWith(RATIO)
  })

  it('uses the package copy table in English while the cell labels match the old screen', async () => {
    const { host } = await render({}, { language: 'en-US' })
    expect(host.querySelector<HTMLElement>('.business-settings__content > h3.intelligence-section-title')?.textContent)
      .toBe('Dashboard')
    expect([...host.querySelectorAll<HTMLElement>('.business-card__title')].map((node) => node.textContent))
      .toEqual(['Perpetual positioning & funding', 'Market state'])
    expect([...host.querySelectorAll<HTMLElement>('.business-card__label')].map((node) => node.textContent))
      .toContain('Binance futures positioning')
    expect([...host.querySelectorAll<HTMLElement>('.business-cell__title')].map((node) => node.textContent))
      .toEqual(['永续持仓名义额', '资金费率', '多空比', '清算地图', 'BTC', 'ETH', '纳指'])
  })

  it('mounts through settings-hub with the same title/grid DOM hierarchy and seven rows', async () => {
    installBridge()
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(SettingsHubDrawer, {
        initialEntry: 'module:derivatives' as const,
        open: true,
        onClose: () => undefined
      }))
    })
    await flush()
    await flush()
    await flush()
    const setting = document.body.querySelector<HTMLElement>(
      '.settings-hub__setting[data-settings-setting="contract-sources"]'
    )
    expect(setting).not.toBeNull()
    const content = setting!.querySelector<HTMLElement>(
      '.intelligence-detail-scroll > .business-settings__content[data-business-content="dashboard"]'
    )
    expect(content).not.toBeNull()
    const heading = content!.querySelector<HTMLElement>(':scope > h3.intelligence-section-title')
    expect(heading?.textContent).toBe('看板')
    expect(heading?.nextElementSibling?.className).toBe('business-module-grid')
    expect(setting!.querySelectorAll('[data-cell-id]')).toHaveLength(7)
  })
})
