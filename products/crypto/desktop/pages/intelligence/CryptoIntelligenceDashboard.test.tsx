// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import type { ExchangeSlotView, RetrospectStateView } from '@capabilities/retrospect'
import type { PortfolioSnapshotView } from '@capabilities/retrospect'
import { productText } from '../../shared/i18n/productText'
import { CryptoIntelligenceDashboard } from './CryptoIntelligenceDashboard'
import { dashboardCellId, QUOTES_STATUS_ROW_CELLS, resetDashboardCellEnabledCacheForTests, useDashboardCellEnabled, type CellEnabledIo } from '@capabilities/data-sources/ui'
import { notifySettingsRevision } from '@capabilities/data-sources/ui'
import { dashboardFeedStatusPublicPolicy } from '@capabilities/market-watch/browser'

const asOf = '2026-08-05T00:00:00.000Z'
const text = productText['zh-CN'].pages.intelligence.portal.dashboard
let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  // 会话缓存是模块级的（它要在页面卸载后还活着），用例之间必须清掉。
  resetDashboardCellEnabledCacheForTests()
  vi.useRealTimers()
  document.body.replaceChildren()
})

/** 一格都不关时的基线：跨资产那一路问一次快照（BTC/ETH 要它）。 */
function clients() {
  const crossAssetQuery = vi.fn(async () => ({ state: 'unavailable' as const, cause: 'query' as const }))
  // 恐惧贪婪搬到「恐惧与防跌溢价」卡之后，看板只从这一条复合查询读两半。
  const sentimentOptionsQuery = vi.fn(async (input: { asOf: string; timeZone: string }) => ({
    asOf: input.asOf, windowDays: 30 as const, timeZone: input.timeZone,
    fearGreed: { state: 'empty' as const }, optionSkew: { state: 'not-connected' as const }
  }))
  const macroQuery = vi.fn(async (_input?: { dollarSourceId?: string }) => ({ state: 'unavailable' as const }))
  return {
    crossAssetQuery,
    sentimentOptionsQuery,
    macroQuery,
    crossAssetClient: {
      acquire: vi.fn(async () => ({ state: 'active' as const, leaseId: 'lease-1' })),
      renew: vi.fn(async () => ({ state: 'active' as const })),
      release: vi.fn(async () => undefined),
      refresh: vi.fn(async () => undefined),
      query: crossAssetQuery
    },
    sentimentOptionsClient: { query: sentimentOptionsQuery },
    macroMarketClient: { query: macroQuery }
  }
}

async function render(cellEnabledIo: CellEnabledIo | undefined, extraProps: Record<string, unknown> = {}) {
  vi.useFakeTimers()
  const built = clients()
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(
      createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement(CryptoIntelligenceDashboard, {
          client: { queryMonth: async () => ({ state: 'available' as const, asOf, events: [] }) },
          sentimentOptionsClient: built.sentimentOptionsClient,
          fundingRateClient: { query: async () => ({ state: 'empty' as const, asOf }) },
          openInterestClient: { query: async () => ({ state: 'empty' as const, asOf, window: '7d' as const }) },
          crossAssetClient: built.crossAssetClient as never,
          dashboardFeedStatusClient: {
            query: async () => ({
              state: 'available' as const,
              sources: dashboardFeedStatusPublicPolicy.sourceIds.map(sourceId => ({ sourceId, enabled: true, hasCredential: true }))
            })
          },
          macroMarketClient: built.macroMarketClient as never,
          now: () => new Date(asOf),
          onConfigureSources: () => undefined,
          onManageSource: () => undefined,
          text,
          ...(cellEnabledIo === undefined ? {} : { cellEnabledIo }),
          ...extraProps
        } as never)
      })
    )
  })
  // 两拍：一格读盘（启用表）+ 各 client 的首次异步答案。
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
  return { container: host, ...built }
}

describe('dashboard cells read only when the reader left them on', () => {
  it('keeps every 市场状态 row when the enable map is missing a key', async () => {
    const { container } = await render({ read: async () => ({}) })
    const rows = Array.from(container.querySelectorAll('[data-status-row]')).map((row) => row.getAttribute('data-status-row'))
    expect(rows).toContain('index')
    expect(rows).toContain('btc')
    expect(rows).toContain('eth')
  })

  it('keeps the dollar row a data row while only its fallback cell is on', async () => {
    // 真机 2026-11-25：读者关掉「美元（RealMarketAPI）」那格、只开「美元（备用）」，合成美元已经采到，
    // 行却被整行遮成「没启用」——行状态与取源一样只看主格。一行有两格时，任一格能读就是数据行。
    const main = QUOTES_STATUS_ROW_CELLS.dxy[0]!
    const fallback = QUOTES_STATUS_ROW_CELLS.dxy[1]!
    const onlyFallback = await render({
      read: async () => ({ [main]: false, [fallback]: true }),
      readSelection: async () => ({ [fallback]: 'twelve-data-market' })
    })
    const row = onlyFallback.container.querySelector('[data-status-row="dxy"]')!
    // 遮罩行带 `data-source-state`；数据行/待接入行没有它。
    expect(row.getAttribute('data-source-state')).toBeNull()
    // 而且取源走的是备用格那一个（不是主格的 RealMarketAPI）。
    expect(onlyFallback.macroQuery).toHaveBeenCalledWith({ dollarSourceId: 'twelve-data-market' })
  })

  it('says the row is off only when every cell of that row is off', async () => {
    const [main, fallback] = QUOTES_STATUS_ROW_CELLS.dxy
    const bothOff = await render({ read: async () => ({ [main!]: false, [fallback!]: false }) })
    expect(bothOff.container.querySelector('[data-status-row="dxy"]')?.getAttribute('data-source-state')).toBe('disabled')
  })

  it('drops the disabled 纳指 row, keeps BTC/ETH, and leaves the shared collection untouched', async () => {
    const ndxCell = QUOTES_STATUS_ROW_CELLS.index[0]!
    const on = await render(undefined)
    const off = await render({ read: async () => ({ [ndxCell]: false }) })

    // ① 纳指那一行改成「数据未被启用」的状态行（不是删行），同源的 BTC/ETH 两格照旧。
    const indexRow = off.container.querySelector('[data-status-row="index"]')!
    expect(indexRow.getAttribute('data-source-state')).toBe('disabled')
    // 行级也点名了（2026-11-12）：格关了报格名（纳指），不再是笼统的「数据未被启用」。
    expect(indexRow.textContent).toContain('纳指')
    expect(indexRow.textContent).not.toContain('数据未被启用')
    expect(off.container.querySelector('[data-status-row="btc"]')).not.toBeNull()
    expect(off.container.querySelector('[data-status-row="eth"]')).not.toBeNull()
    // ② 关掉一格不等于关掉源：跨资产那一路的调用次数与不关时相同（BTC/ETH 仍要它）。
    expect(off.crossAssetQuery).toHaveBeenCalledTimes(on.crossAssetQuery.mock.calls.length)
    expect(off.crossAssetQuery.mock.calls.length).toBeGreaterThan(0)
  })

  it('stops the cross-asset read entirely when every cell it feeds is off', async () => {
    const off = await render({
      read: async () => ({
        [QUOTES_STATUS_ROW_CELLS.index[0]!]: false,
        [QUOTES_STATUS_ROW_CELLS.btc[0]!]: false,
        [QUOTES_STATUS_ROW_CELLS.eth[0]!]: false
      })
    })
    expect(off.crossAssetQuery).not.toHaveBeenCalled()
    // 三条线都不可用：图不画，行留成状态行。
    expect(off.container.querySelector('[data-asset-line="index"]')).toBeNull()
    expect(off.container.querySelector('[data-status-row="index"]')?.getAttribute('data-source-state')).toBe('disabled')
  })

  it('keeps the card read when the fear-and-greed cell is off, and shows the disabled row', async () => {
    const off = await render({ read: async () => ({ [dashboardCellId('fear-greed', 'index')]: false }) })
    // 这一条查询同时喂两半：关掉恐惧贪婪那一格不等于关掉偏斜那半，所以请求照发；
    // 被关掉的是左半的读数，由下面那行「没启用」说出来，不是不发请求。
    expect(off.sentimentOptionsQuery).toHaveBeenCalled()
    // 卡仍在（用户 2026-11-11：不能因为没启用就不渲染），读数区被遮罩盖住。
    const card = off.container.querySelector('.mi-defensive-premium')
    expect(card).not.toBeNull()
    // 关掉的格不再盖遮罩（界面设计 2026-11-11）：图照画，图下方那一行说「没启用」。
    expect(card!.querySelector('.mi-source-veil')).toBeNull()
    expect(card!.querySelector('[data-sentiment-state]')?.getAttribute('data-sentiment-state')).toBe('disabled')
  })

  it('asks the dollar reading for the source the reader chose, and only that one', async () => {
    const chosen = await render({
      read: async () => ({}),
      readSelection: async () => ({ [dashboardCellId('quotes', 'usd')]: 'twelve-data-market' })
    })
    expect(chosen.macroQuery).toHaveBeenCalledWith({ dollarSourceId: 'twelve-data-market' })
    // 同一格不许同时读两个源：请求里只出现选中的那个，没有第二个源的字段。
    const payloads = chosen.macroQuery.mock.calls.map((call) => Object.keys(call[0] ?? {}))
    expect(payloads.every((keys) => keys.length <= 1)).toBe(true)
  })

  it('keeps reading the default primary source when no choice was made', async () => {
    const defaulted = await render({ read: async () => ({}) })
    expect(defaulted.macroQuery).toHaveBeenCalledWith({})
  })

  it('asks for the fallback cell’s source when the reader turned the primary dollar cell off', async () => {
    // 真机 2026-11-24：读者把「美元（RealMarketAPI）」那格关掉、只开「美元（备用）Twelve Data」，
    // 美元行却还是空的——取源只看主格，仍去要真实 DXY（被套餐拒）。行是"任一格启用就在读"，
    // 取源也必须跟着启用的那一格走，否则数据到了也不显示。
    const fallback = await render({
      read: async () => ({
        [dashboardCellId('quotes', 'usd')]: false,
        [dashboardCellId('quotes', 'usd-fallback')]: true
      }),
      readSelection: async () => ({
        [dashboardCellId('quotes', 'usd')]: 'realmarketapi-market',
        [dashboardCellId('quotes', 'usd-fallback')]: 'twelve-data-market'
      })
    })
    expect(fallback.macroQuery).toHaveBeenCalledWith({ dollarSourceId: 'twelve-data-market' })
  })

  it('keeps the primary cell’s source while that cell is on, whatever the fallback cell says', async () => {
    const both = await render({
      read: async () => ({}),
      readSelection: async () => ({
        [dashboardCellId('quotes', 'usd')]: 'realmarketapi-market',
        [dashboardCellId('quotes', 'usd-fallback')]: 'twelve-data-market'
      })
    })
    expect(both.macroQuery).toHaveBeenCalledWith({ dollarSourceId: 'realmarketapi-market' })
  })

  it('reads everything when the enable map cannot be read (缺省 = 启用)', async () => {
    const { crossAssetQuery, sentimentOptionsQuery, container } = await render({ read: async () => { throw new Error('unreadable') } })
    expect(crossAssetQuery).toHaveBeenCalled()
    expect(sentimentOptionsQuery).toHaveBeenCalled()
    expect(container.querySelector('[data-status-row="index"]')).not.toBeNull()
  })
})


describe('policy path keeps one placement in every state', () => {
  /**
   * 2026-11-15 布局改了：政策那张卡不再存在，它的三支状态由**钟表卡的政策行**接住，
   * 钟表卡在左栏顶部那一排里；右栏顶部改放 AI 结论。能力（未启用要说清、要能去开）不变，
   * 由 `cryptoDashboard.test.tsx` 里那 5 条迁移用例继续盯着。
   */
  it('says the rate cell is off inside the clock card, and keeps the rail for the conclusion', async () => {
    const slot = document.createElement('div')
    slot.setAttribute('data-dashboard-policy-slot', '')
    document.body.append(slot)
    const { container } = await render(
      { read: async () => ({ [dashboardCellId('policy-path', 'probability')]: false }) },
      { policySlot: slot }
    )
    // 句子仍按**哪一格没启用**点名，但渲染在钟表卡里（左栏那一排），不再是旧政策卡。
    expect(container.querySelector('.mi-clock__policy-note')?.textContent).toContain('利率未启用')
    // 右栏顶部那格现在只装 AI 结论的挂点，不再装政策卡。
    expect(slot.querySelector('[data-dashboard-conclusion-slot]')).not.toBeNull()
    slot.remove()
  })
})


describe('格级启用表跟随同窗口的设置变更', () => {
  function renderHook(io: CellEnabledIo) {
    const seen: Array<ReturnType<typeof useDashboardCellEnabled>> = []
    function Probe(): null {
      seen.push(useDashboardCellEnabled({ io }))
      return null
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => { root!.render(<Probe />) })
    return seen
  }

  it('re-reads after a sources revision from another surface', async () => {
    let cells: Record<string, boolean> = { [dashboardCellId('policy-path', 'probability')]: false }
    const reads: string[] = []
    const io: CellEnabledIo = {
      read: async () => { reads.push('read'); return cells },
      readSelection: async () => ({})
    }
    const seen = renderHook(io)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(seen.at(-1)!.cells[dashboardCellId('policy-path', 'probability')]).toBe(false)

    // 抽屉里打开那一格 → 发 sources 信号 → 看板这一层重读，不再停在旧的 false。
    cells = {}
    act(() => notifySettingsRevision('sources', 'config-drawer'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(seen.at(-1)!.cells[dashboardCellId('policy-path', 'probability')]).toBeUndefined()
    expect(reads.length).toBeGreaterThanOrEqual(2)
  })

  it('serves the second entry from the same session cache instead of re-reading over IPC', async () => {
    // 2026-12-07 实测：每次进入看板要 3051ms，其中 2840.6ms（93%）waited on this read. 页面切走再切回
    // 会整页重挂载，于是那份配置每次都重读一遍。缓存之后第二次进入应当 0 次 IPC。
    let reads = 0
    const io: CellEnabledIo = {
      read: async () => { reads += 1; return { [dashboardCellId('quotes', 'ust10y')]: false } },
      readSelection: async () => ({})
    }
    const first = renderHook(io)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(first.at(-1)!.cells[dashboardCellId('quotes', 'ust10y')]).toBe(false)
    const afterFirst = reads
    expect(afterFirst).toBe(1)

    // 切走：整棵子树卸载。再切回：新的一次挂载，读口还开着。
    await act(async () => root?.unmount())
    root = createRoot(document.body.appendChild(document.createElement('div')))
    const second: Array<ReturnType<typeof useDashboardCellEnabled>> = []
    function Second(): null {
      second.push(useDashboardCellEnabled({ io }))
      return null
    }
    act(() => { root!.render(<Second />) })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    // 第二次进入立刻就有值（不用等 IPC），而且**没有再发一次读**。
    expect(second.at(-1)!.ready).toBe(true)
    expect(second.at(-1)!.cells[dashboardCellId('quotes', 'ust10y')]).toBe(false)
    expect(reads).toBe(afterFirst)
  })

  it('drops the cache the moment a sources revision says the settings changed', async () => {
    // 缓存不许「读到过期」：设置侧写完发 sources 信号，下一次进入必须看到新的值。
    let cells: Record<string, boolean> = { [dashboardCellId('quotes', 'ust10y')]: false }
    let reads = 0
    const io: CellEnabledIo = {
      read: async () => { reads += 1; return cells },
      readSelection: async () => ({})
    }
    renderHook(io)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(reads).toBe(1)

    // 读者在抽屉里把这一格打开 → 写侧发信号 → 缓存作废。
    cells = { [dashboardCellId('quotes', 'ust10y')]: true }
    act(() => notifySettingsRevision('sources', 'config-drawer'))
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(reads).toBe(2)

    // 之后再进一次拿到的是**新值**（缓存的已经不是旧那份）。
    await act(async () => root?.unmount())
    root = createRoot(document.body.appendChild(document.createElement('div')))
    const seen: Array<ReturnType<typeof useDashboardCellEnabled>> = []
    function Again(): null {
      seen.push(useDashboardCellEnabled({ io }))
      return null
    }
    act(() => { root!.render(<Again />) })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(seen.at(-1)!.cells[dashboardCellId('quotes', 'ust10y')]).toBe(true)
  })

  it('never runs two reads at once (one round in flight, the rest coalesce into one more)', async () => {
    let inFlight = 0
    let maxInFlight = 0
    let started = 0
    let release: (() => void) | undefined
    const io: CellEnabledIo = {
      read: () => new Promise<Record<string, boolean>>((resolve) => {
        started += 1
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        release = () => { inFlight -= 1; resolve({}) }
      }),
      readSelection: async () => ({})
    }
    renderHook(io)
    await act(async () => { await Promise.resolve() })
    act(() => { notifySettingsRevision('sources', 'a'); notifySettingsRevision('sources', 'b') })
    expect(maxInFlight).toBe(1)
    await act(async () => { release?.(); await Promise.resolve(); await Promise.resolve() })
    expect(maxInFlight).toBe(1)
    // 两条信号排队后**补读了恰好一轮**（首读 1 + 补读 1）：只断言「没有并发」会被
    // 「根本不重读」蒙混过去——摘掉订阅那一次它照样绿，那就不叫判据。
    expect(started).toBe(2)
  })
})

/**
 * 接线守卫：四张卡的标题前都必须有身份徽记，且模块键写对。
 * 徽记组件已迁平台，这里只钉产品页/能力挂载处的 moduleId 接线。
 */
describe('card zodiac identity wiring', () => {
  const wiring = [
    ['products/crypto/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx', "moduleId: 'market-state'"],
    ['products/crypto/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx', "moduleId: 'fear-greed'"],
    ['products/crypto/desktop/features/industry/capital-conditions/useProductFundsLedgerChrome.ts', "moduleId: 'capital'"],
    ['capabilities/derivatives/ui/positioning/PositioningPanel.tsx', 'useDerivativesIdentity']
  ] as const

  it('hands every card its own module key', () => {
    for (const [file, marker] of wiring) {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8')
      expect(source, file).toContain(marker)
    }
  })
})

describe('top bar Position review button (B2-6)', () => {
  function slotOf(exchangeId: string): ExchangeSlotView {
    return {
      exchangeId,
      displayName: exchangeId === 'okx' ? { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' } : { 'zh-CN': '币安', 'en-US': 'Binance' },
      connectionId: null,
      status: 'not-configured',
      enabled: false,
      hasCredentials: false,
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
      lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null,
      streams: []
    }
  }

  it('sits between the daily briefing and configure buttons; opens the shared PortfolioDrawer and returns focus to the button', async () => {
    const state: RetrospectStateView = {
      syncDefaults: { policy: 'balanced' },
      slots: [slotOf('binance'), slotOf('okx')],
      readAt: asOf
    }
    const snapshot: PortfolioSnapshotView = {
      readAt: asOf, connections: [], coinGroups: [], unmapped: [], unsupported: [],
      overview: {
        derivativeEquity: {
          label: 'total', caliber: 'derivative-equity', unit: 'USDT', total: null,
          availability: 'unavailable', components: [], missingReasons: []
        },
        derivativeUnrealizedPnl: {
          label: 'total', caliber: 'derivative-unrealized-pnl', unit: 'USDT', total: null,
          availability: 'unavailable', components: [], missingReasons: []
        },
        spotCoverage: { coinCount: null, rowCount: null, availability: 'unavailable', missingReasons: [] },
        excludedSources: []
      }
    }
    const invoke = vi.fn(async (_productId: string, method: string) => {
      if (method === 'retrospect.getState') return state
      if (method === 'retrospect.getPortfolioSnapshot') return snapshot
      throw new Error(`unexpected method ${method}`)
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const { container } = await render({ read: async () => ({}) })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const labels = [...container.querySelectorAll('.mi-crypto-dashboard__tools button')]
      .map((button) => button.textContent?.trim())
    expect(labels).toEqual(['今日简报', '持仓复盘', '配置情报源'])
    const positionButton = [...container.querySelectorAll<HTMLButtonElement>('.mi-crypto-dashboard__tools button')]
      .find((button) => button.textContent?.trim() === '持仓复盘')!
    await act(async () => positionButton.click())
    await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
    expect(document.body.querySelector('[data-side-drawer]')).not.toBeNull()
    expect(document.body.textContent).toContain('午马 · 持仓复盘')
    expect(document.body.textContent).toContain('还没有连接交易所账户。')
    const close = [...document.body.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.getAttribute('aria-label') === '关闭抽屉')!
    await act(async () => close.click())
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(document.body.querySelector('[data-side-drawer]')).toBeNull()
    expect(document.activeElement).toBe(positionButton)
  })

  it('when the briefing button is hidden, Position review is first before configure', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('unexpected invoke')
    })
    vi.stubGlobal('platform', { products: { invoke } })
    const { container } = await render({ read: async () => ({}) }, { briefingEnabled: false })
    const labels = [...container.querySelectorAll('.mi-crypto-dashboard__tools button')]
      .map((button) => button.textContent?.trim())
    expect(labels).toEqual(['持仓复盘', '配置情报源'])
  })
})
