// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SourcesSettingsPanel } from '@capabilities/data-sources/ui'
import { CapitalSourceSettings } from '@capabilities/funds-ledger/ui'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../shared/i18n/productText'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import { cellEnabledClient } from '../../shared/ipc/cellEnabledClient'
import { buildSourcesUiRuntime } from './sourcesUiRuntime'

/**
 * S3 等价判据（旧屏不动、新设置面进包）：
 * 同一份设置数据，旧屏「采集与数据 → 看板 → 资金面」与能力包 `settings/` 的 capital 面
 * **渲染出的卡逐项相同、写入的 payload 逐值相等**。
 */
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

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
  }
]

const VIEW = {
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
          sourceId: 'cryptoetf-etf-flows', providerId: 'cryptoetf', enabled: true, visibility: 'visible',
          collection: 'adapter', collectionOwner: 'adapter', healthState: 'healthy', healthMarker: 'none'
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

const SCHEDULES = [{
  id: 'market-intelligence.collect:defillama-stablecoins',
  trigger: { kind: 'interval', intervalMs: 600_000 },
  nextRunAt: '2026-12-19T09:00:00.000Z', lastRunAt: '2026-12-19T08:50:00.000Z', lastRunStatus: null
}]

type Call = Readonly<{ method: string; payload: unknown }>

function stubBridge(): { calls: Call[] } {
  const calls: Call[] = []
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    if (method === 'intelligenceSources.getSettingsView') return VIEW
    if (method === 'intelligenceSources.listProfiles') return PROFILES
    if (method === 'intelligenceSources.getPageState') return { definitions: [] }
    if (method === 'intelligence.readCellEnabled') return {}
    if (method === 'intelligence.setCellEnabled' || method === 'intelligence.setCellSelection') return undefined
    if (method === 'intelligenceSources.saveProfile') {
      const input = payload as Record<string, unknown>
      return { profile: { profileId: `profile-${String(input.sourceId)}`, enabled: true, updatedAt: '2026-12-19T01:00:00.000Z', ...input } }
    }
    throw new Error(`unexpected method: ${method}`)
  })
  vi.stubGlobal('platform', {
    products: { invoke },
    jobs: { listSchedules: async () => SCHEDULES }
  })
  return { calls }
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function mountOld(): Promise<{ host: HTMLElement; calls: Call[] }> {
  const { calls } = stubBridge()
  const language = 'zh-CN' as const
  const resolveText = (key: string, params?: Readonly<Record<string, string | number>>): string =>
    resolveProductTextKey(language, key, params)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <ShellLanguageProvider language={language}>
        <ShellTimeZoneProvider timeZone="UTC">
          <SourcesSettingsPanel
            cellEnabledIo={cellEnabledClient}
            initialBusinessPosition={{ business: 'dashboard' }}
            onOpenSourceConfig={() => undefined}
            pane="business"
            runtime={buildSourcesUiRuntime(resolveText)}
            text={productText[language].settings.intelligenceSources} />
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await flush()
  return { host, calls }
}

async function mountNew(): Promise<{ host: HTMLElement; calls: Call[] }> {
  const { calls } = stubBridge()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      <ShellLanguageProvider language="zh-CN">
        <ShellTimeZoneProvider timeZone="UTC">
          <CapitalSourceSettings onOpenSourceConfig={() => undefined} />
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await flush()
  return { host, calls }
}

function capitalCard(host: HTMLElement): HTMLElement {
  const card = host.querySelector<HTMLElement>('[data-business-card="capital"]')
  if (card === null) throw new Error('capital card not rendered')
  return card
}

/** antd Select 的自动 id 每次挂载递增：比较结构时中性化，避免把序号差异当成 DOM 差异。 */
function normalized(html: string): string {
  return html.replace(/rc_select_\d+/gu, 'rc_select_N')
    .replace(/_r_[a-z0-9]+_/gu, '_r_N_')
    .replace(/aria-controls="[^"]*"/gu, 'aria-controls="N"')
}

describe('S3 等价：旧屏 capital 卡与能力包 settings 的 capital 面', () => {
  it('同一数据渲染：整张卡的 DOM 结构、文案与 attributes 逐项相同', async () => {
    const old = await mountOld()
    const oldCard = capitalCard(old.host)
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const next = await mountNew()
    const newCard = capitalCard(next.host)
    expect(normalized(newCard.outerHTML)).toBe(normalized(oldCard.outerHTML))
  })

  it('切换备用格：两边写出的 cell payload 逐值相等', async () => {
    const old = await mountOld()
    const oldRow = capitalCard(old.host).querySelector<HTMLElement>('[data-cell-id="capital:etf-fallback"]')!
    await act(async () => { oldRow.querySelector<HTMLElement>('[role="switch"]')!.click() })
    await flush()
    const oldWrites = old.calls.filter((call) =>
      call.method === 'intelligence.setCellEnabled' || call.method === 'intelligence.setCellSelection')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    const next = await mountNew()
    const newRow = capitalCard(next.host).querySelector<HTMLElement>('[data-cell-id="capital:etf-fallback"]')!
    await act(async () => { newRow.querySelector<HTMLElement>('[role="switch"]')!.click() })
    await flush()
    const newWrites = next.calls.filter((call) =>
      call.method === 'intelligence.setCellEnabled' || call.method === 'intelligence.setCellSelection')
    expect(newWrites).toEqual(oldWrites)
  })

  it('改档：两边 saveProfile 的 payload 逐值相等', async () => {
    const old = await mountOld()
    const oldPreset = capitalCard(old.host).querySelector<HTMLElement>('[data-preset-row="defillama-stablecoins"]')!
    await act(async () => { oldPreset.querySelector<HTMLElement>('.ant-select-selector')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const oldOption = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === '高频')!
    await act(async () => { oldOption.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    const oldSave = old.calls.find((call) => call.method === 'intelligenceSources.saveProfile')!
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    const next = await mountNew()
    const newPreset = capitalCard(next.host).querySelector<HTMLElement>('[data-preset-row="defillama-stablecoins"]')!
    await act(async () => { newPreset.querySelector<HTMLElement>('.ant-select-selector')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) })
    const newOption = [...document.body.querySelectorAll<HTMLElement>('.ant-select-item-option')]
      .find((entry) => entry.textContent?.trim() === '高频')!
    await act(async () => { newOption.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    const newSave = next.calls.find((call) => call.method === 'intelligenceSources.saveProfile')!
    expect(newSave.payload).toEqual(oldSave.payload)
  })
})
