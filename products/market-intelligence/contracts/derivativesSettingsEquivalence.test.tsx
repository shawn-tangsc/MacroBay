// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { JobScheduleView } from '@platform/jobs'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { BusinessSettingsContent, readSourceCadence } from '@capabilities/data-sources/ui'
import { DerivativesSourcesSettings, resolveDerivativesText } from '@capabilities/derivatives/ui'
import type { IntelligenceSourceProfile } from '@capabilities/data-sources'

import { productText } from '../desktop/shared/i18n/productText'
import { resolveProductTextKey } from '../desktop/shared/i18n/productTextKey'
import { renderWithSourcesUi } from '../desktop/settings/intelligence-sources/sourcesUiTestSupport'

/**
 * S4 等价判据：同一份数据进来的旧「业务设置」行 vs 新 `capabilities/derivatives/settings`
 * 行，**整行 outerHTML 逐字符相同**（同一格 id / 同一文案 / 同一开关状态 / 同一频率行）；
 * 写入 payload 另有 `DerivativesSourcesSettings.test.tsx` 钉住。旧设置入口本轮不切换。
 */
const BINANCE = 'binance-futures-positioning'
const RATIO = '0xrouter-futures-long-short-ratio'
const LIQUIDATION = '0xrouter-futures-liquidation-map'
const CELL_IDS = [
  'positioning:oi', 'positioning:funding', 'positioning:多空比', 'positioning:清算地图',
  'quotes:btc', 'quotes:eth', 'quotes:ndx'
] as const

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

const SCHEDULES = [{
  id: 'market-intelligence.collect:binance-futures-positioning',
  trigger: { kind: 'interval', intervalMs: 600_000 },
  nextRunAt: '2026-12-19T01:00:00.000Z',
  lastRunAt: '2026-12-19T00:50:00.000Z',
  lastRunStatus: 'succeeded'
}] as unknown as readonly JobScheduleView[]

const VIEW = {
  groups: [{
    providers: [{
      displayName: '币安',
      sources: [
        { sourceId: BINANCE, enabled: true, collection: 'adapter', collectionOwner: 'adapter', visibility: 'visible' },
        { sourceId: RATIO, enabled: true, collection: 'none', collectionOwner: 'product', visibility: 'visible' },
        { sourceId: LIQUIDATION, enabled: true, collection: 'none', collectionOwner: 'product', visibility: 'visible' }
      ]
    }]
  }]
}

let root: Root | undefined
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  delete (globalThis as unknown as { window?: { platform?: unknown } }).window?.platform
})

const resolveText = (key: string): string =>
  resolveProductTextKey('zh-CN', key) || resolveDerivativesText('zh-CN', key)

/** React `useId` 的 `_r_N_` 是每个根实例的序号，不是同一份数据；比较前只抹掉这一处动态编号。 */
function stableHtml(html: string): string {
  return html.replace(/_r_[0-9a-z]+_/gu, '_r_X_')
}

async function renderOld(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const t = productText['zh-CN'].settings.intelligenceSources
  const cadence = readSourceCadence(SCHEDULES, 'market-intelligence.collect:')
  await act(async () => {
    renderWithSourcesUi(root!, createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(BusinessSettingsContent, {
          business: 'dashboard',
          isCellEnabled: () => undefined,
          isSourceEnabled: () => true,
          onCellToggle: () => undefined,
          onPresetChange: () => undefined,
          presets: { [BINANCE]: 'balanced' },
          builtinCadence: new Set([RATIO, LIQUIDATION]),
          cadence,
          cadenceAvailable: true,
          resolveText,
          sourceNames: t.sourceNames
        })
      })
    }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return host
}

async function renderNew(): Promise<HTMLElement> {
  const calls: unknown[] = []
  const invoke = async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    switch (method) {
      case 'intelligence.readCellEnabled':
        return {}
      case 'intelligenceSources.getSettingsView':
        return VIEW
      case 'intelligenceSources.listProfiles':
        return [PROFILE]
      case 'intelligenceSources.saveProfile':
        return { profile: PROFILE }
      default:
        return undefined
    }
  }
  const scope = globalThis as unknown as { window?: { platform?: unknown } }
  scope.window = scope.window ?? {}
  scope.window.platform = {
    products: { invoke },
    jobs: { listSchedules: async () => [...SCHEDULES] }
  }
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(DerivativesSourcesSettings)
      })
    }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return host
}

describe('derivatives 设置 S4 与旧业务设置屏逐值等价', () => {
  it('the seven derivative rows render the same cell HTML as the old screen', async () => {
    const oldHost = await renderOld()
    const oldRows = new Map(CELL_IDS.map((cellId) => {
      const row = oldHost.querySelector<HTMLElement>(`[data-cell-id="${cellId}"]`)
      expect(row, `old ${cellId}`).not.toBeNull()
      return [cellId, stableHtml(row!.outerHTML)] as const
    }))
    const oldTitles = new Map(['positioning', 'quotes'].map((card) => [
      card,
      oldHost.querySelector(`[data-business-card="${card}"] .business-card__title`)?.textContent
    ]))
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const newHost = await renderNew()
    for (const cellId of CELL_IDS) {
      const newRow = newHost.querySelector<HTMLElement>(`[data-cell-id="${cellId}"]`)
      expect(newRow, `new ${cellId}`).not.toBeNull()
      expect(stableHtml(newRow!.outerHTML), cellId).toBe(oldRows.get(cellId))
    }
    // 两张模块卡的标题与格名：旧屏读产品表，新屏读包内表，逐字相同。
    for (const [card, title] of [['positioning', '永续持仓与资金费率'], ['quotes', '市场状态']] as const) {
      expect(oldTitles.get(card)).toBe(title)
      expect(newHost.querySelector(`[data-business-card="${card}"] .business-card__title`)?.textContent).toBe(title)
    }
    expect([...newHost.querySelectorAll<HTMLElement>('.business-cell__title')].map((node) => node.textContent))
      .toEqual(['永续持仓名义额', '资金费率', '多空比', '清算地图', 'BTC', 'ETH', '纳指'])
  })
})
