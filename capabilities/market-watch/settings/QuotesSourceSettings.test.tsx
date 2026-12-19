// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { IntelligenceSourceProfile } from '@capabilities/data-sources'

import { QuotesSourceSettings } from './QuotesSourceSettings'
import type { MarketWatchSettingsView } from './marketWatchSettingsClient'

const REALMARKET = 'realmarketapi-market'
const TWELVE = 'twelve-data-market'

const PROFILE: IntelligenceSourceProfile = {
  profileId: 'p-realmarket',
  sourceId: REALMARKET,
  enabled: true,
  collectionPreset: 'balanced',
  scopePolicy: 'watchlist-priority',
  rawArchiveEnabled: false,
  retentionMode: 'balanced',
  autoReplayAfterParserUpgrade: false,
  updatedAt: '2026-12-19T00:00:00.000Z'
}

const VIEW: MarketWatchSettingsView = {
  groups: [{
    providers: [{
      sources: [
        { sourceId: REALMARKET, enabled: true, collection: 'adapter', collectionOwner: 'adapter', visibility: 'visible' },
        { sourceId: TWELVE, enabled: true, collection: 'none', collectionOwner: 'product', visibility: 'visible' }
      ]
    }]
  }]
}

type InvokeCall = Readonly<{ productId: string; method: string; payload: unknown }>

function installBridge(cellEnabled: Readonly<Record<string, boolean>> = {}) {
  const calls: InvokeCall[] = []
  const profiles = [PROFILE]
  const invoke = vi.fn(async (productId: string, method: string, payload?: unknown) => {
    calls.push({ productId, method, payload })
    switch (method) {
      case 'intelligence.readCellEnabled': return { ...cellEnabled }
      case 'intelligenceSources.getSettingsView': return VIEW
      case 'intelligenceSources.listProfiles': return [...profiles]
      case 'intelligence.setCellEnabled':
      case 'intelligence.setCellSelection': return undefined
      default: throw new Error(`unexpected method: ${method}`)
    }
  })
  const listSchedules = vi.fn(async () => [])
  const scope = globalThis as unknown as { window?: { platform?: unknown } }
  scope.window = scope.window ?? {}
  scope.window.platform = { products: { invoke }, jobs: { listSchedules } }
  return { calls }
}

let root: Root | undefined
beforeEach(() => { document.body.replaceChildren() })
afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  delete (globalThis as unknown as { window?: { platform?: unknown } }).window?.platform
})

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function render(cellEnabled: Readonly<Record<string, boolean>> = {}, language: 'zh-CN' | 'en-US' = 'zh-CN') {
  const bridge = installBridge(cellEnabled)
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellLanguageProvider, {
      language,
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(QuotesSourceSettings, {})
      })
    }))
  })
  await flush()
  return { host, calls: bridge.calls }
}

const callsOf = (calls: readonly InvokeCall[], method: string): unknown[] =>
  calls.filter((call) => call.method === method).map((call) => call.payload)

describe('market-watch 设置（S6）：quotes 美元/黄金主备四格', () => {
  it('renders the four cells with the old cell ids, titles and source names', async () => {
    const { host } = await render()
    expect([...host.querySelectorAll<HTMLElement>('[data-business-card]')].map((node) => node.getAttribute('data-business-card')))
      .toEqual(['quotes'])
    expect([...host.querySelectorAll<HTMLElement>('.business-card__title')].map((node) => node.textContent))
      .toEqual(['市场状态'])
    expect([...host.querySelectorAll<HTMLElement>('.business-cell__title')].map((node) => node.textContent))
      .toEqual(['美元', '黄金'])
    expect([...host.querySelectorAll<HTMLElement>('[data-cell-id]')].map((node) => node.getAttribute('data-cell-id')))
      .toEqual(['quotes:usd', 'quotes:usd-fallback', 'quotes:gold', 'quotes:gold-fallback'])
    expect([...host.querySelectorAll<HTMLElement>('.business-card__label')].map((node) => node.textContent))
      .toEqual(['RealMarketAPI 美元指数', 'Twelve Data 宏观行情', 'RealMarketAPI 美元指数', 'Twelve Data 宏观行情'])
  })

  it('writes the same cell payloads: disable writes only the cell, enable also selects its source', async () => {
    const { host, calls } = await render({ 'quotes:usd-fallback': false })
    const usd = host.querySelector<HTMLElement>('[data-cell-id="quotes:usd"] [role="switch"]')!
    await act(async () => { usd.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    expect(callsOf(calls, 'intelligence.setCellEnabled')).toEqual([{ cellId: 'quotes:usd', enabled: false }])
    expect(callsOf(calls, 'intelligence.setCellSelection')).toEqual([])
    calls.length = 0

    const fallback = host.querySelector<HTMLElement>('[data-cell-id="quotes:usd-fallback"] [role="switch"]')!
    await act(async () => { fallback.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    await flush()
    // 同一格组只留一个源：先关同组主格、再开这一格（与旧屏一致）。
    expect(callsOf(calls, 'intelligence.setCellEnabled')).toEqual([
      { cellId: 'quotes:usd', enabled: false },
      { cellId: 'quotes:usd-fallback', enabled: true }
    ])
    expect(callsOf(calls, 'intelligence.setCellSelection')).toEqual([
      { cellId: 'quotes:usd-fallback', sourceId: TWELVE }
    ])
  })

  it('uses package copy in English while cell labels stay the old screen labels', async () => {
    const { host } = await render({}, 'en-US')
    expect([...host.querySelectorAll<HTMLElement>('.business-card__title')].map((node) => node.textContent))
      .toEqual(['Market state'])
    expect([...host.querySelectorAll<HTMLElement>('.business-cell__title')].map((node) => node.textContent))
      .toEqual(['美元', '黄金'])
    expect(host.textContent ?? '').not.toContain(REALMARKET)
  })
})
