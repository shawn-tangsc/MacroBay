// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { CapitalSourceSettings } from './CapitalSourceSettings'
import { fundsLedgerCapitalCellGroups } from './capitalSourceSettingsModel'
import { resolveFundsLedgerSettingsText } from './fundsLedgerSettingsText'

/**
 * funds-ledger 的 capital 三格设置面（S3）：内容与旧屏逐项等价——三格、三行、同名同值，
 * 开关与频率写入走与旧屏同一组方法、同一份 payload。
 */
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Call = Readonly<{ method: string; payload: unknown }>

const PROFILES = [
  {
    profileId: 'profile-stable', sourceId: 'defillama-stablecoins', enabled: true,
    collectionPreset: 'balanced', scopePolicy: 'all', rawArchiveEnabled: false,
    retentionMode: 'compact', autoReplayAfterParserUpgrade: false, updatedAt: '2026-12-19T00:00:00.000Z'
  },
  {
    profileId: 'profile-etf', sourceId: 'cryptoetf-etf-flows', enabled: true,
    collectionPreset: 'frequent', scopePolicy: 'all', rawArchiveEnabled: false,
    retentionMode: 'compact', autoReplayAfterParserUpgrade: false, updatedAt: '2026-12-19T00:00:00.000Z'
  },
  {
    profileId: 'profile-fallback', sourceId: '0xrouter-aggregate-provider', enabled: true,
    collectionPreset: 'manual', scopePolicy: 'all', rawArchiveEnabled: false,
    retentionMode: 'compact', autoReplayAfterParserUpgrade: false, updatedAt: '2026-12-19T00:00:00.000Z'
  }
]

function settingsView(options: { sourceDisabled?: boolean } = {}): unknown {
  return {
    groups: [{
      category: 'crypto',
      providers: [{
        providerId: 'defillama', displayName: 'DeFiLlama', credential: 'none', healthMarker: 'none',
        sources: [
          {
            sourceId: 'defillama-stablecoins', providerId: 'defillama', enabled: true, visibility: 'visible',
            collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy', healthMarker: 'none'
          },
          {
            sourceId: 'cryptoetf-etf-flows', providerId: 'cryptoetf', enabled: options.sourceDisabled !== true,
            visibility: 'visible', collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy',
            healthMarker: 'none'
          },
          {
            sourceId: '0xrouter-aggregate-provider', providerId: '0xrouter', enabled: true, visibility: 'visible',
            collection: 'none', healthState: 'off', healthMarker: 'none'
          }
        ]
      }]
    }],
    counts: { total: 3, enabled: 3, pending: 0, failed: 0 }
  }
}

const SCHEDULES = [{
  id: 'market-intelligence.collect:defillama-stablecoins',
  trigger: { kind: 'interval', intervalMs: 600_000 },
  nextRunAt: '2026-12-19T09:00:00.000Z', lastRunAt: '2026-12-19T08:50:00.000Z', lastRunStatus: null
}]

function stubBridge(options: Readonly<{
  saveFails?: number
  loadFails?: number
  cellEnabled?: Record<string, boolean>
  sourceDisabled?: boolean
}> = {}): { calls: Call[] } {
  const calls: Call[] = []
  let remainingSaveFailures = options.saveFails ?? 0
  let remainingLoadFailures = options.loadFails ?? 0
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    if (method === 'intelligenceSources.getSettingsView') {
      if (remainingLoadFailures > 0) { remainingLoadFailures -= 1; throw new Error('load failed') }
      return settingsView({ ...(options.sourceDisabled === undefined ? {} : { sourceDisabled: options.sourceDisabled }) })
    }
    if (method === 'intelligenceSources.listProfiles') return PROFILES
    if (method === 'intelligence.readCellEnabled') return options.cellEnabled ?? {}
    if (method === 'intelligence.setCellEnabled' || method === 'intelligence.setCellSelection') return undefined
    if (method === 'intelligenceSources.saveProfile') {
      if (remainingSaveFailures > 0) { remainingSaveFailures -= 1; throw new Error('save failed') }
      const input = payload as Record<string, unknown>
      return {
        profile: {
          profileId: `profile-${String(input.sourceId)}`, enabled: true, updatedAt: '2026-12-19T01:00:00.000Z',
          ...input
        }
      }
    }
    throw new Error(`unexpected method: ${method}`)
  })
  vi.stubGlobal('platform', {
    products: { invoke },
    jobs: { listSchedules: async () => SCHEDULES }
  })
  return { calls }
}

async function mount(
  language: 'zh-CN' | 'en-US' = 'zh-CN',
  options: Parameters<typeof stubBridge>[0] = {},
  props: { onOpenSourceConfig?: (sourceId: string) => void } = {}
): Promise<{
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
          <CapitalSourceSettings {...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig })} />
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await flush()
  return { host, calls }
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

const row = (host: HTMLElement, cellId: string): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-cell-id="${cellId}"]`)!

describe('capital 三格设置面', () => {
  it('模型：三格按格键归成两组（稳定币 / ETF + ETF 备用），格键与源逐字不变', () => {
    const groups = fundsLedgerCapitalCellGroups()
    expect(groups.map((group) => group.key)).toEqual(['stablecoin', 'etf'])
    expect(groups[0]?.cells.map((cell) => cell.cellKey)).toEqual(['stablecoin'])
    expect(groups[1]?.cells.map((cell) => cell.cellKey)).toEqual(['etf', 'etf-fallback'])
    expect(groups.flatMap((group) => group.cells.map((cell) => cell.sourceId))).toEqual([
      'defillama-stablecoins', 'cryptoetf-etf-flows', '0xrouter-aggregate-provider'
    ])
  })

  it('文案：两语键集相等，查不到的键原样返回不冒充句子', () => {
    const zh = resolveFundsLedgerSettingsText('zh-CN', 'fundsLedger.settings.capital.title')
    const en = resolveFundsLedgerSettingsText('en-US', 'fundsLedger.settings.capital.title')
    expect(zh).toBe('资金面')
    expect(en).toBe('Capital')
    expect(resolveFundsLedgerSettingsText('zh-CN', 'fundsLedger.unknown.key')).toBe('fundsLedger.unknown.key')
  })

  it('渲染出与旧屏同一张 capital 卡：三行、同源名、同格 id、主轴开备用关', async () => {
    const { host } = await mount()
    const card = host.querySelector<HTMLElement>('[data-business-card="capital"]')
    expect(card).not.toBeNull()
    expect(card!.querySelector('.business-card__title')?.textContent).toBe('资金面')
    expect([...card!.querySelectorAll('.business-cell__title')].map((node) => node.textContent))
      .toEqual(['稳定币', 'ETF'])
    const rows = [...card!.querySelectorAll<HTMLElement>('[data-business-row]')]
    expect(rows.map((node) => node.getAttribute('data-business-row'))).toEqual([
      'defillama-stablecoins', 'cryptoetf-etf-flows', '0xrouter-aggregate-provider'
    ])
    expect(rows.map((node) => node.getAttribute('data-cell-id'))).toEqual([
      'capital:stablecoin', 'capital:etf', 'capital:etf-fallback'
    ])
    expect(rows.map((node) => node.getAttribute('data-cell-enabled'))).toEqual(['true', 'true', 'false'])
    expect(rows.map((node) => node.textContent)).toEqual([
      expect.stringContaining('DeFiLlama 稳定币'),
      expect.stringContaining('CryptoETF ETF 净流入'),
      expect.stringContaining('0xRouter 接入凭据')
    ])
    // 频率行：可调的两个有档位下拉；备用源没有通用采集器（collection: none）→ 内置频率，不画下拉。
    expect(row(host, 'capital:stablecoin').querySelector('[data-preset-row="defillama-stablecoins"]')).not.toBeNull()
    expect(row(host, 'capital:etf').querySelector('[data-preset-row="cryptoetf-etf-flows"]')).not.toBeNull()
    const fallback = row(host, 'capital:etf-fallback')
    expect(fallback.querySelector('[data-preset-builtin="true"]')?.textContent).toContain('内置频率')
    expect(fallback.querySelector('[data-preset-row] select, [data-preset-row] [role="combobox"]')).toBeNull()
    // 行上锚点与旧屏一致（模板/实例键/定位锚）。
    expect(row(host, 'capital:stablecoin').querySelector('[data-preset-row]')?.getAttribute('data-setting-key'))
      .toBe('setting:sources.collection-preset@defillama-stablecoins')
  })

  it('英文界面沿用旧屏的源名与三格字面量，不把源 id 印出来', async () => {
    const { host } = await mount('en-US')
    expect(row(host, 'capital:stablecoin').textContent).toContain('DeFiLlama stablecoins')
    expect(row(host, 'capital:etf-fallback').textContent).toContain('0xRouter credential anchor')
    expect(host.textContent).not.toContain('defillama-stablecoins')
    expect(host.textContent).not.toContain('cryptoetf-etf-flows')
  })

  it('打开备用格：先关同组主格再开备用，并写同组选中（payload 与旧屏一致）', async () => {
    const { host, calls } = await mount()
    const switcher = row(host, 'capital:etf-fallback').querySelector<HTMLElement>('[role="switch"]')
    expect(switcher).not.toBeNull()
    await act(async () => { switcher!.click() })
    await flush()
    const writes = calls.filter((call) => call.method === 'intelligence.setCellEnabled' || call.method === 'intelligence.setCellSelection')
    expect(writes.map((call) => [call.method, call.payload])).toEqual([
      ['intelligence.setCellEnabled', { cellId: 'capital:etf', enabled: false }],
      ['intelligence.setCellEnabled', { cellId: 'capital:etf-fallback', enabled: true }],
      ['intelligence.setCellSelection', { cellId: 'capital:etf-fallback', sourceId: '0xrouter-aggregate-provider' }]
    ])
    expect(row(host, 'capital:etf-fallback').getAttribute('data-cell-enabled')).toBe('true')
    expect(row(host, 'capital:etf').getAttribute('data-cell-enabled')).toBe('false')
  })

  it('改档写字档案：按源单字段 patch，payload 与旧屏 toSaveProfileInput 同形', async () => {
    const { host, calls } = await mount()
    const presetRow = row(host, 'capital:stablecoin').querySelector<HTMLElement>('[data-preset-row="defillama-stablecoins"]')!
    const selector = presetRow.querySelector<HTMLElement>('.ant-select-selector')
    expect(selector).not.toBeNull()
    await act(async () => { selector!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === '高频')
    expect(option).toBeDefined()
    await act(async () => { option!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    const save = calls.find((call) => call.method === 'intelligenceSources.saveProfile')
    expect(save?.payload).toMatchObject({
      sourceId: 'defillama-stablecoins',
      collectionPreset: 'frequent',
      scopePolicy: 'all',
      rawArchiveEnabled: false,
      retentionMode: 'compact',
      autoReplayAfterParserUpgrade: false
    })
  })

  it('写完失败：回滚档位并给一句失败与重试，重试再跑同一笔写', async () => {
    const { host, calls } = await mount('zh-CN', { saveFails: 1 })
    const presetRow = row(host, 'capital:stablecoin').querySelector<HTMLElement>('[data-preset-row="defillama-stablecoins"]')!
    const selector = presetRow.querySelector<HTMLElement>('.ant-select-selector')!
    await act(async () => { selector.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const option = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === '高频')
    await act(async () => { option!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(host.textContent).toContain('保存失败，请重试。')
    const retry = [...host.querySelectorAll<HTMLElement>('button')]
      .find((button) => button.textContent?.trim() === '重试')
    expect(retry).toBeDefined()
    expect(calls.filter((call) => call.method === 'intelligenceSources.saveProfile')).toHaveLength(1)
    await act(async () => { retry!.click() })
    await flush()
    expect(calls.filter((call) => call.method === 'intelligenceSources.saveProfile')).toHaveLength(2)
    expect(host.textContent).not.toContain('保存失败，请重试。')
  })

  it('读不到设置：error 态 + 重试；重试成功后回到三格', async () => {
    const { host } = await mount('zh-CN', { loadFails: 1 })
    expect(host.querySelector('[data-business-card="capital"]')).toBeNull()
    const retry = host.querySelector<HTMLElement>('button')
    expect(retry).not.toBeNull()
    await act(async () => { retry!.click() })
    await flush()
    expect(host.querySelector('[data-business-card="capital"]')).not.toBeNull()
    expect(host.querySelectorAll('[data-business-row]')).toHaveLength(3)
  })

  it('源被关掉：整行给「打开源配置」的跳转，开关禁用，点了把源 id 交回宿主', async () => {
    const opened: string[] = []
    const { host } = await mount('zh-CN', { sourceDisabled: true }, {
      onOpenSourceConfig: (sourceId) => { opened.push(sourceId) }
    })
    const etf = row(host, 'capital:etf')
    expect(etf.getAttribute('data-source-disabled')).toBe('true')
    expect(etf.querySelector('[role="switch"]')?.getAttribute('aria-disabled')).toBe('true')
    expect(etf.getAttribute('role')).toBe('button')
    expect(etf.getAttribute('aria-label')).toBe('打开 CryptoETF ETF 净流入 的配置')
    await act(async () => { etf.click() })
    expect(opened).toEqual(['cryptoetf-etf-flows'])
  })

  it('源被关掉但宿主没给跳转：整行不带按钮语义、不可聚焦、点了不报错', async () => {
    const { host } = await mount('zh-CN', { sourceDisabled: true })
    const etf = row(host, 'capital:etf')
    expect(etf.getAttribute('role')).toBeNull()
    expect(etf.getAttribute('tabindex')).toBeNull()
    expect(etf.getAttribute('aria-label')).toBeNull()
    expect(etf.querySelector('.business-card__label--action')).toBeNull()
    await act(async () => { etf.click() })
  })
})
