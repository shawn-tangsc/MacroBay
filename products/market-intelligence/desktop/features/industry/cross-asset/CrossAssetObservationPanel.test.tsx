// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CrossAssetObservationPanel } from './CrossAssetObservationPanel'
import { EVENT_LABEL_FONT_PX } from './crossAssetEventLabelLayout'
import { crossAssetRowSources } from './crossAssetRowSource'
import { productText } from '../../../shared/i18n/productText'
import { parseCrossAssetSnapshot } from '../../../../contracts/crossAssetObservationContracts'
import { createCrossAssetSnapshotQuery } from '../../../../service/intelligence/cross-asset/crossAssetSnapshotQuery'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { resolveStateViewText, STATE_VIEW_ACTION_KEYS } from '@platform/ui/components/state'
import { marketWatchText } from '@capabilities/market-watch/ui'

/**
 * 每个用例之后都把时钟还回去。
 *
 * 这个文件里有几条用例要推进重试阶梯（装假计时器）；漏掉归还时，**后面所有用例**都在假时钟里跑——
 * antd 浮层延迟与 `vi.waitFor` 的轮询就都变成「要有人替它推进才动」，同一份代码时而绿、时而红。
 * 与 `useMacroMarketSnapshot.test.tsx` / `useCrossAssetObservation.test.tsx` 的做法一致。
 */
afterEach(() => { vi.useRealTimers() })

/** 展示时区由窗口级 provider 提供；测试固定 UTC，断言才与宿主时区无关。 */
const ScopedCrossAssetObservationPanel = (props: Parameters<typeof CrossAssetObservationPanel>[0]): React.ReactElement =>
  createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CrossAssetObservationPanel, props) })

describe('cross-asset observation workspace', () => {
  it('keeps the status table a table: a class name that already means `display: flex` cost a day', async () => {
    const css = readFileSync('capabilities/market-watch/ui/CrossAssetObservationPanel.css', 'utf8')
    const panel = readFileSync('capabilities/market-watch/ui/CrossAssetObservationPanel.tsx', 'utf8')
    // `mi-cross-asset__status` is the quote-status line above and is declared `display: flex`. A
    // table wearing that class is not a table: its header and body become two anonymous tables with
    // independent column widths, so the figures never line up with their headings.
    expect(panel).toContain('className="mi-cross-asset__status-table"')
    expect(panel).not.toMatch(/<table className="mi-cross-asset__status"/)
    // The table's own rule must not set `display` at all: `table-layout: fixed` only means
    // something to a table, and one stray `display: flex` silently splits header from body.
    const tableRule = css.match(/\.mi-cross-asset__status-table\s*\{([^}]*)\}/)
    expect(tableRule?.[1] ?? '').not.toMatch(/display\s*:/)
    expect(tableRule?.[1] ?? '').toMatch(/table-layout:\s*fixed/)
    expect(css).toMatch(/\.mi-cross-asset__status-table \.mi-cross-asset__status-col\s*\{\s*width:\s*30%/)
    // Six columns now (name, level, four windows): the level column has its own bounded width, each
    // window column an explicit share, and a hairline divides the figures so four two-decimal
    // percentages cannot run together into one string.
    expect(css).toMatch(/\.mi-cross-asset__status-table \.mi-cross-asset__status-col-latest\s*\{\s*width:\s*16%/)
    expect(css).toMatch(/\.mi-cross-asset__status-table \.mi-cross-asset__status-col-window\s*\{\s*width:\s*13\.5%/)
    expect(css).toContain(".mi-cross-asset__status-table thead th + th, .mi-cross-asset__status-table tbody td + td { border-left: 1px solid")
    expect(css).toMatch(/\.mi-cross-asset__status-table tbody td \{[^}]*font-size: 9\.5px/)
    expect(css).toMatch(/\.mi-cross-asset__status-table th, \.mi-cross-asset__status-table td \{ padding: 3px 2px/)
  })

  it('prints the inputs it does not have as missing, with no figure anywhere in those rows', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const now = Date.parse('2026-09-14T12:00:00.000Z')
    const snapshot = createCrossAssetSnapshotQuery({ now: () => now, store: { revision: 0, queryAt: () => [] },
      live: () => ({ state: 'limited', quotes: { index: { state: 'stale', price: '712.30', tradedAtMs: now, receivedAtMs: now }, btc: { state: 'missing' }, eth: { state: 'missing' } } }) }).query({ range: '24h' })
    const client = { acquire: async () => ({ state: 'active', leaseId: 'test-lease', expiresAt: Date.now() + 30_000 }), query: async () => snapshot, release: vi.fn(async () => ({ state: 'released' })) }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      const rows = [...host.querySelectorAll<HTMLTableRowElement>('[data-status-row]')]
      // The whole reading order, macro drivers first: the block states its own coverage instead of
      // leaving the reader to wonder why the dollar is absent.
      // **只有盘中这五排**：日频那两行已经有「国债收益率 · 日频」卡（用户 2026-11-22 定），
      // 这张表里再出现一次就是同一条数据两种说法。
      expect(rows.map(row => row.dataset.statusRow)).toEqual(['dxy', 'gold', 'index', 'btc', 'eth'])
      expect(host.querySelector('[data-status-section="daily"]')).toBeNull()
      expect(host.textContent).not.toContain('日频')
      expect(host.querySelectorAll('[data-asset-daily]')).toHaveLength(0)
      // The index row has no reading here either: with no stored bar from either leg it says 未接入
      // rather than showing the number a row with data would show.
      const missing = rows.filter(row => row.dataset.connected === 'false')
      expect(missing.map(row => row.dataset.statusRow)).toEqual(['dxy', 'gold', 'index'])
      for (const row of missing) {
        // The honesty guard, stated structurally: a planned row has no price and no return cell at
        // all, and its one value cell names the gap instead of filling it. A label may contain a
        // digit ("美债 10Y"); a figure may not appear.
        expect(row.querySelectorAll('[data-asset-price], [data-asset-return]')).toHaveLength(0)
        const value = row.querySelector('.mi-cross-asset__not-connected')
        expect(value?.textContent).toContain(text.notConnected)
        expect(value?.textContent).not.toMatch(/[0-9]/)
      }
      for (const row of rows.filter(row => row.dataset.connected === 'true')) expect(row.textContent).toMatch(/[0-9]|—/)
    } finally { await act(async () => root.unmount()) }
  })

  it('draws no empty quote-status container once both quotes are live', async () => {
    // 界面设计 2026-11-09 对行 26 的边界：删块级药丸之后**不留空白容器**。这条线只在「有报价需要说明」
    // 时才该存在；两条都实时时它不该留在 DOM 里。
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const now = Date.now()
    const client = {
      acquire: async () => ({ state: 'active', leaseId: 'lease', expiresAt: now + 30_000 }),
      renew: async () => ({ state: 'active' }),
      release: vi.fn(async () => ({ state: 'released' })),
      query: async () => createCrossAssetSnapshotQuery({ now: () => now, store: { revision: 0, queryAt: () => [] },
        live: () => ({ state: 'live', quotes: {
          index: { state: 'live', price: '712.30', tradedAtMs: now, receivedAtMs: now },
          btc: { state: 'live', price: '61230.10', tradedAtMs: now, receivedAtMs: now },
          eth: { state: 'live', price: '2411.20', tradedAtMs: now, receivedAtMs: now }
        } }) }).query({ range: '24h' })
    }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      expect(host.querySelector('.mi-cross-asset__status')).toBeNull()
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('waits for the macro read instead of claiming 未接入 first', async () => {
    // 用户 11-02 报过「先闪一下获取失败再出数据」，同类：两行在 macro 未结算时曾落回注册表的
    // `planned`（未接入），读完再变「已接入」。未结算就是加载态，不许先给一个结论。
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroState: 'loading', text })))
      for (const id of ['dxy', 'gold']) {
        const row = host.querySelector(`[data-status-row="${id}"]`)
        expect(row?.getAttribute('data-status-loading'), id).toBe('true')
        expect(row?.textContent, id).not.toContain(text.notConnected)
      }
      // 指数与两条加密行不归这两路读管，仍是既有形态。
      expect(host.querySelector('[data-status-row="btc"]')?.getAttribute('data-status-loading')).toBeNull()
    } finally { await act(async () => root.unmount()) }
  })

  // The dashboard's 市场状态 block reads the macro snapshot: the dollar is the product's own
  // synthesis and says so, gold is a licensed level, and the two rate rows still have no source.
  it('shows the collected dollar and gold readings, labelling the computed dollar index', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const asOf = '2026-09-14T12:00:00.000Z'
    const macro = { state: 'available', asOf, source: { enabled: true, hasCredential: true }, readings: [
      { seriesId: 'dxy-synthetic', level: 101.42, atMs: Date.parse(asOf), returns: { '15m': 0.12, '1h': 0.34, '24h': 0.78, '7d': 0.56 }, synthetic: true },
      { seriesId: 'xau-usd', level: 3412.55, atMs: Date.parse(asOf), returns: { '15m': 0.05, '1h': 0.15, '24h': -0.4 } }
    ], caveats: ['synthetic-dollar-index', 'provider-time-series'] }
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro as never, text })))
      expect(host.querySelector('[data-status-row="dxy"][data-connected="true"]')).not.toBeNull()
      expect(host.querySelector('[data-asset-price="dxy"]')?.textContent).toBe('101.42')
      expect(host.querySelector('[data-asset-return="dxy:15m"]')?.textContent).toBe('+0.12%')
      expect(host.querySelector('[data-asset-return="dxy:7d"]')?.textContent).toBe('+0.56%')
      // 合成不再挂 pill（用户 2026-11-25）：wire 上的 caveat 仍带着，界面改在行名旁的 ⓘ 里说。
      expect(host.querySelector('[data-synthetic="dxy"]')).toBeNull()
      expect(macro.caveats).toContain('synthetic-dollar-index')
      expect(host.querySelector('[data-status-row="gold"][data-connected="true"]')).not.toBeNull()
      expect(host.querySelector('[data-asset-price="gold"]')?.textContent).toBe('3412.55')
      // 7d was not in the gold reading: the cell is a dash, not a zero. Its accessible name now says
      // **why** —「库里没有这一窗口的收盘对」——因为「本次还没落库」那一支已由服务端回退到上一根桶。
      // It is not a control, so there is no tooltip and no focus stop.
      const missing = host.querySelector('[data-asset-return="gold:7d"]')
      expect(missing?.textContent).toBe(text.windowNoData)
      expect(missing?.getAttribute('title')).toBeNull()
      expect(missing?.getAttribute('tabindex')).toBeNull()
      expect(missing?.getAttribute('aria-label')).toBe(text.windowNoPair)
      expect(missing?.getAttribute('data-window-reason')).toBe('missing')
      expect(missing?.getAttribute('data-unavailable')).toBe('true')
      expect(host.querySelector('[data-asset-return="dxy:15m"]')?.getAttribute('data-unavailable')).toBeNull()
      expect(host.querySelector('[data-status-row="gold"] [data-synthetic]')).toBeNull()
      const headers = [...host.querySelectorAll('.mi-cross-asset__status-table thead th')].map(th => th.textContent)
      expect(headers).toEqual([text.statusColumns.asset, text.statusColumns.latest, '15m', '1h', '24h', '7d'])
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  /**
   * 用户 2026-11-27：「这里美元黄金的名字给我支持点击，点击后跳到最权威官方的官方 url 界面上」。
   *
   * 钉四件：① 五行行名（美元 / 黄金 / 纳指 / BTC / ETH）都是链接，地址**只**来自
   * `crossAssetRowSources`（表里渲染、用例断言读同一处，组件源码里不许出现第二份 URL 字面量）；
   * ② 外链走法 `target="_blank"` + `rel="noreferrer"`（主窗 deny 之后交宿主 openExternal，不在本窗
   * 跳转）；③ 可见文字仍是行名本身——不加图标、不加箭头、不加后缀；④ 读屏名说出**去哪**（含站点名）。
   *
   * 纳指那行的读屏名用**指数本尊**的名字（纳斯达克 100），不照读代理标签「QQQ」：这一行退到代理
   * 时代理只是替身，链接永远指向指数本尊的官方页，照读「QQQ」就是说错了去哪。
   */
  it('links all five asset row names to their source pages, and nothing else', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const asOf = '2026-09-14T12:00:00.000Z'
    const macro = { state: 'available', asOf, source: { enabled: true, hasCredential: true }, readings: [
      { seriesId: 'dxy-synthetic', level: 101.42, atMs: Date.parse(asOf), returns: { '15m': 0.12, '1h': 0.34, '24h': 0.78, '7d': 0.56 }, synthetic: true },
      { seriesId: 'xau-usd', level: 3412.55, atMs: Date.parse(asOf), returns: { '15m': 0.05, '1h': 0.15, '24h': -0.4 } }
    ], caveats: ['synthetic-dollar-index', 'provider-time-series'] }
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro as never, text })))
      const linked = [
        // [行, 屏幕上那个名字（也就是读屏名里的名字）]
        ['dxy', text.assetLabels.dxy],
        ['gold', text.assetLabels.gold],
        ['index', text.indexNames.real],
        ['btc', text.assets.btc],
        ['eth', text.assets.eth]
      ] as const
      for (const [id, name] of linked) {
        const source = crossAssetRowSources[id]
        const anchor = host.querySelector(`[data-status-row="${id}"] .mi-cross-asset__row-name a`)
        expect(anchor, id).not.toBeNull()
        // 地址只有一处出处：来源表。
        expect(anchor?.getAttribute('href')).toBe(source.url)
        expect(anchor?.getAttribute('target')).toBe('_blank')
        expect(anchor?.getAttribute('rel')).toBe('noreferrer')
        // 可见文字就是行名，不挂装饰。
        expect(anchor?.textContent, id).toBe(id === 'index' ? text.indexNames.proxy : name)
        expect(anchor?.querySelector('*')).toBeNull()
        // 读屏名说出**去哪**。
        expect(anchor?.getAttribute('aria-label'), id)
          .toBe(text.rowSourceLinkAria.replace('{site}', source.site).replace('{name}', name))
      }
      // 组件里没有第二份 URL 字面量：换页面只改来源表一处。
      const rows = readFileSync('products/market-intelligence/desktop/features/industry/cross-asset/crossAssetStatusRows.tsx', 'utf8')
      expect(rows).not.toMatch(/https?:\/\//)
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it.each([
    ['empty', { state: 'empty', asOf: '2026-09-14T12:00:00.000Z', source: { enabled: true, hasCredential: true }, readings: [], caveats: [] }],
    ['unavailable', { state: 'unavailable' }]
  ])('keeps both macro rows unconnected and figureless when the snapshot is %s', async (_label, macro) => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro as never, text })))
      for (const id of ['dxy', 'gold']) {
        const row = host.querySelector(`[data-status-row="${id}"][data-connected="false"]`)
        expect(row).not.toBeNull()
        // No level, no window cell and no synthetic label: a row without data states the gap.
        expect(row!.querySelectorAll('[data-asset-price], [data-asset-return], [data-synthetic]')).toHaveLength(0)
        const cell = row!.querySelector('.mi-cross-asset__not-connected')
        expect(cell?.textContent).toContain(text.notConnected)
        expect(cell?.textContent).not.toMatch(/[0-9]/)
      }
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('says the interface and main process differ, and keeps a retry because `unreadable` requires one', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const relaunch = vi.fn(async () => undefined)
    ;(window as unknown as { platform: { app: { relaunch: () => Promise<unknown> } } }).platform = { app: { relaunch } }
    const client = {
      acquire: async () => ({ state: 'active', leaseId: 'lease', expiresAt: Date.now() + 30_000 }),
      renew: async () => ({ state: 'active' }),
      query: async () => ({ state: 'unavailable', cause: 'contract' }),
      refresh: vi.fn(async () => ({ state: 'refreshed' })),
      // 客户端契约里 `release` 返回 Promise，钩子对它 `.catch`；返回 undefined 会让卸载路径直接抛。
      release: vi.fn(async () => ({ state: 'released' }))
    }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      // 条件是「契约不一致那句话出现」，不是「刷 6 个微任务」：固定次数是在赌调用链长度，
      // 链一变就红（同一提交两次跑结果不一致的典型来源）。轮询一成立就继续，上限由 `vi.waitFor` 兜住。
      await vi.waitFor(() => { expect(host.textContent).toContain(text.contractMismatch) })
      // 版本不一致时重试没有意义（重读同一份契约），所以这一态的出口是「重启应用」，不是「重试」。
      // 比的是两条平台动作句，不是 `text.retry`——那个键在跨资产文案里根本不存在，比 undefined
      // 永远成立，等于没断言（2026-11-06 预检钩子把它抓出来）。
      const action = host.querySelector('.state-view__action') as HTMLButtonElement
      expect(action).not.toBeNull()
      expect(action.textContent).toBe(resolveStateViewText('zh-CN', STATE_VIEW_ACTION_KEYS.restart_app))
      expect(action.textContent).not.toBe(resolveStateViewText('zh-CN', STATE_VIEW_ACTION_KEYS.retry))
      await act(async () => { action.click() })
      expect(relaunch).toHaveBeenCalledTimes(1)
      // 反过来：点它不该去重读，那正是这一处被改掉的原因。
      expect(client.refresh).not.toHaveBeenCalled()
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('keeps both macro rows unconnected and figureless when no macro snapshot is supplied at all', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      for (const id of ['dxy', 'gold']) {
        const row = host.querySelector(`[data-status-row="${id}"][data-connected="false"]`)
        expect(row).not.toBeNull()
        expect(row!.querySelectorAll('[data-asset-price], [data-asset-return], [data-synthetic]')).toHaveLength(0)
      }
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('preserves the admitted display precision and exposes source and each asset status', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const now = Date.parse('2026-09-14T12:00:00.000Z')
    // The licensed index leg has no history in this fixture, so the row is answered by the tokenised
    // proxy — which is the only leg that carries a live trade, and the one this test reads.
    const proxyBars = Array.from({ length: 289 }, (_, index) => ({
      symbol: 'QQQUSDT' as const, barOpenMs: now - (289 - index) * 300_000, barEndMs: now - (288 - index) * 300_000,
      open: '700', high: '720', low: '690', close: String(700 + index / 100), volume: '1'
    }))
    const snapshot = createCrossAssetSnapshotQuery({ now: () => now,
      store: { revision: 0, queryAt: input => input.symbol === 'QQQUSDT' ? proxyBars.filter(bar => bar.barEndMs <= input.asOfMs) : [] },
      live: () => ({ state: 'limited', quotes: { index: { state: 'stale', price: '712.30', tradedAtMs: now, receivedAtMs: now }, btc: { state: 'missing' }, eth: { state: 'missing' } } }) }).query({ range: '24h' })
    const client = { acquire: async () => ({ state: 'active', leaseId: 'test-lease', expiresAt: Date.now() + 30_000 }), query: async () => snapshot, release: vi.fn(async () => ({ state: 'released' })) }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      expect(host.querySelector('[data-asset-price="index"]')?.textContent).toBe('712.30')
      expect(host.querySelector('[data-status-row="index"]')?.getAttribute('data-index-source')).toBe('proxy')
      expect(host.querySelector('[data-index-proxy="true"]')?.textContent).toBe(text.proxyTag)
      // 整块的来源药丸已撤掉（读者 2026-11-03）：曲线是收盘存档，实时流断了照样画，
      // 而药丸整块写「不可用」，读者只会读成「这张图坏了」。逐资产那行仍在，且只说这一只的情况。
      expect(host.querySelector('[data-source-state]')).toBeNull()
      // 腿级说法（用户 2026-11-11）：这句只说实时报价这条腿，不说「这个资产没有数据」。
      expect(host.querySelector('[data-quote-asset="btc"]')?.textContent).toBe(`${text.assets.btc} ${text.quoteLeg.missing}`)
      for (const asset of ['index', 'btc', 'eth']) expect(host.querySelector(`[data-status-row="${asset}"][data-connected="true"]`)).not.toBeNull()
      // 2026-12-09 结构改动（界面设计签字）：卡头**横跨整卡**，它就是卡根的直接子元素；
      // 一张卡只有一个 h2（卡名），右列的「同一起点收益率」是分区小标题 h3。
      expect(host.querySelectorAll('.mi-cross-asset > header')).toHaveLength(1)
      expect(host.querySelectorAll('.mi-cross-asset h2')).toHaveLength(1)
      expect(host.querySelector('.mi-cross-asset > header h2')?.textContent).toContain(text.statusTitle)
      expect(host.querySelector('.mi-cross-asset > footer')).toBeNull()
      // 代理说明的 ⓘ 跟着卡名走：卡头横跨整卡后它不在左列里了。
      const proxyInfo = host.querySelector<HTMLButtonElement>('.mi-cross-asset__header button[aria-label]')
      expect(proxyInfo?.getAttribute('aria-label')).toBe(text.subtitle)
      // 代理说明那颗 ⓘ 不是死按钮（界面设计 2026-11-07）：点一下钉住整段，再点或 Esc 收起。
      // 它原来挂在 Tooltip 上、`onSelect` 是空的——一段远长于提示上限的话，配一颗点了没反应的按钮。
      expect(proxyInfo?.getAttribute('aria-expanded')).not.toBe('true')
      await act(async () => { proxyInfo?.click() })
      await vi.waitFor(() => {
        expect(proxyInfo?.getAttribute('aria-expanded')).toBe('true')
        expect(document.querySelector('[data-popover-content]')?.textContent).toContain(text.subtitle)
      })
      // 收起它再继续：下面那颗图表 ⓘ 打开的是另一段说明，两层同时开着会让「读到哪一句」变成运气。
      await act(async () => { proxyInfo?.click() })
      await vi.waitFor(() => { expect(proxyInfo?.getAttribute('aria-expanded')).toBe('false') })
      // 2026-12-09：分区标题、ⓘ、窗口、刷新都上移到卡头，图区那行 toolbar 不再存在。
      const toolbar = host.querySelector('.mi-cross-asset__header-right')!
      // 刷新在最右格（窗口组旁边），分区标题与 ⓘ 在右格。
      const refresh = host.querySelector<HTMLButtonElement>(`.mi-cross-asset__header-far button[aria-label="${text.refresh}"]`)
      expect(refresh).not.toBeNull()
      expect(refresh?.textContent).toBe('')
      const info = toolbar.querySelector<HTMLButtonElement>(`button[aria-label="${text.analysis}"]`)!
      expect(info).not.toBeNull()
      await act(async () => { info.click() })
      // 收起的浮层节点还留在 DOM 里，所以按内容找这一个，而不是取「第一个 tooltip」。
      await vi.waitFor(() => {
        const bubble = [...document.querySelectorAll('[role="tooltip"]')]
          .map(node => node.textContent ?? '').find(entry => entry.includes(text.coverage))
        expect(bubble).toBeDefined()
        expect(bubble).toContain('2026-09-14 12:00:00 GMT')
      })
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it.each(['zh-CN', 'en-US'] as const)('has no duplicate configuration summary or entry while preserving the observation workspace in %s', async language => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText[language].pages.intelligence.portal.dashboard.crossAsset
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }),
      release: vi.fn(), getSourceConfiguration: async () => ({ state: 'configured', enabled: false }) }
    vi.useFakeTimers()
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      // Not ready yet is not a failed read: the error surface only appears after the retry ladder
      // (1+2+4+8+16s) is exhausted, so these assertions advance past it.
      await act(async () => { await vi.advanceTimersByTimeAsync(40_000) })
      expect(host.querySelector('[data-cross-asset-workspace]')).not.toBeNull()
      expect(host.querySelector('section')?.getAttribute('aria-label')).toBe(text.title)
      // 拿不到行情**不再整块换提示**（用户 2026-11-11：结构要留）：表头与列名都在，
      // 状态句在表头下第一行，动作只剩标题行那一颗「再试一次」。
      expect(host.querySelector('[data-cross-asset-region="status"]')).not.toBeNull()
      expect(host.querySelectorAll('.mi-cross-asset__status-table thead th')).toHaveLength(6)
      const channelRow = host.querySelector('tbody[data-channel-state="unavailable"] td')
      expect(channelRow, 'the sentence sits in the table, under its header').not.toBeNull()
      expect(channelRow?.querySelector('.mi-source-state[data-state="unreadable"]')).not.toBeNull()
      expect(host.querySelector('[data-cross-asset-region="chart"] .state-view--error')).toBeNull()
      // 跨市场观察 is temporarily unrendered (its data and i18n keys are untouched); this guard is
      // flipped back when the aside returns.
      expect(host.querySelector('[data-cross-asset-region="observations"]')).toBeNull()
      const removedCopy = language === 'zh-CN' ? ['管理配置', '测试接口', '已配置', '使用默认配置', '配置状态未知'] : ['Manage source', 'Test interface', 'Configured', 'Default configuration', 'Configuration unknown']
      for (const label of removedCopy) expect(host.textContent).not.toContain(label)
      expect([...host.querySelectorAll('button')].some(button => button.getAttribute('aria-label') === text.refresh)).toBe(true)
      expect(host.querySelector('input[type="password"], input[type="text"]')).toBeNull()
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('never leaves a fake clock installed for the cases that come after it', () => {
    // 上一条按语言跑两遍、装了假计时器。它不还回去的话，这个文件里**后面所有用例**都在假时钟里跑：
    // antd 的浮层延迟、`vi.waitFor` 的轮询都变成「要有人替它推进才动」，于是同一份代码时而绿、时而红。
    // 这条守卫在任何一次泄漏之后立刻红，比等一次难复现的 flake 便宜。
    expect(vi.isFakeTimers()).toBe(false)
  })

  it('shows the gold live price with its badge, and no badge at all when there is no live tick', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const asOf = '2026-09-14T12:00:00.000Z'
    const atMs = Date.parse(asOf)
    const macro = (live?: unknown) => ({
      state: 'available', asOf, source: { enabled: true, hasCredential: true }, caveats: ['synthetic-dollar-index', 'provider-time-series'],
      readings: [
        { seriesId: 'dxy-synthetic', level: 101.42, atMs, returns: { '15m': 0.12, '1h': 0.34 }, synthetic: true },
        { seriesId: 'xau-usd', level: 3412.55, atMs, returns: { '15m': 0.05, '1h': 0.15, '4h': 0.2, '24h': -0.4 }, ...(live === undefined ? {} : { live }) }
      ]
    })
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro({ state: 'live', price: '3413.90', atMs: atMs + 5_000 }) as never, text })))
      // The 最新 cell shows the stream price alone; the freshness tag rides with the asset name, the
      // way the synthetic tag does, rather than qualifying the figure it sits behind.
      const price = host.querySelector('[data-asset-price="gold"]')!
      expect(price.textContent).toContain('3413.90')
      expect(host.querySelector('[data-asset-price="gold"] [data-live-state]')).toBeNull()
      // 「实时」这一档不再挂 pill（用户 2026-11-25）；那句话住在行名旁的 ⓘ 里，仍然带观测时间。
      expect(host.querySelector('[data-status-row="gold"] th [data-live-state]')).toBeNull()
      // ⓘ 里那句话仍在，而且填了观测时间：模板里的 `{time}` 不能空着。
      const infoButton = host.querySelector<HTMLButtonElement>('[data-status-row="gold"] th button')!
      await act(async () => { infoButton.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); infoButton.focus() })
      const hintText = document.querySelector('[data-row-hint="gold"]')?.textContent ?? document.body.textContent ?? ''
      const hintHead = text.liveHint.split('{time}')[0]!.trim()
      expect(hintText.startsWith(hintHead) || hintText.includes(hintHead)).toBe(true)
      expect(hintText).not.toContain('{time}')
      // The four windows are still the closed-bar figures: the live tick moved none of them.
      expect(host.querySelector('[data-asset-return="gold:15m"]')?.textContent).toBe('+0.05%')
      expect(host.querySelector('[data-asset-return="gold:24h"]')?.textContent).toBe('−0.40%')
      // The dollar row carries no live badge, even though it is the other connected macro row.
      expect(host.querySelector('[data-status-row="dxy"] [data-live-state]')).toBeNull()

      // A delayed tick still keeps the badge: that one is a warning, not a live claim.
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro({ state: 'stale', price: '3413.90', atMs }) as never, text })))
      expect(host.querySelector('[data-status-row="gold"] th [data-live-state]')?.textContent).toBe(text.liveStateLabels.stale)

      // No live field: the cell falls back to the stored level, with no invented figure.
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro() as never, text })))
      const stored = host.querySelector('[data-asset-price="gold"]')!
      expect(stored.textContent).toBe('3412.55')
      expect(stored.querySelector('[data-live-state]')).toBeNull()
      expect(stored.textContent).not.toContain('3413.90')
      expect(host.querySelector('[data-status-row="gold"][data-connected="true"]')).not.toBeNull()
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('leaves the four closed windows untouched when a live tick arrives, in both languages', async () => {
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const asOf = '2026-09-14T12:00:00.000Z'
    const atMs = Date.parse(asOf)
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      for (const language of ['zh-CN', 'en-US'] as const) {
        const text = marketWatchText[language].pages.intelligence.portal.dashboard.crossAsset
        const macro = {
          state: 'available', asOf, source: { enabled: true, hasCredential: true }, caveats: [],
          readings: [{ seriesId: 'xau-usd', level: 3412.55, atMs, returns: {}, live: { state: 'live' as const, price: '3413.90', atMs } }]
        }
        await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, macroSnapshot: macro as never, text })))
        // 实时那一档不挂 pill；价格照旧是流上的价，四个窗口仍是已闭合 K 线的答案。
        expect(host.querySelector('[data-live-state]')).toBeNull()
        expect(host.querySelector('[data-asset-price="gold"]')?.textContent).toContain('3413.90')
        // Every window the store could not answer stays a dash: a live price never fills a hole.
        for (const window of ['15m', '1h', '24h', '7d']) {
          expect(host.querySelector(`[data-asset-return="gold:${window}"]`)?.textContent).toBe(text.windowNoData)
        }
      }
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('owns three responsive layouts, a full-width plot and one dashboard overflow rule', () => {
    const css = readFileSync('capabilities/market-watch/ui/CrossAssetObservationPanel.css', 'utf8')
    expect(css).toContain('container-type: inline-size')
    expect(css).toContain('@container mi-cross-asset (min-width: 1200px)')
    // The status block carries six columns, so the wide/medium left tracks were widened from
    // 330px/270px; the chart keeps the middle track in both layouts.
    expect(css).toContain('--mi-cross-asset-quote-wide: 380px')
    expect(css).toContain('--mi-cross-asset-quote-medium: 320px')
    expect(css).toContain('minmax(0, var(--mi-cross-asset-quote-wide)) minmax(0, 1fr)')
    expect(css).toContain('@container mi-cross-asset (min-width: 800px)')
    expect(css).toContain('var(--mi-cross-asset-quote-medium) minmax(0, 1fr)')
    // 跨市场观察 is temporarily unrendered, so its track token and rules are gone with it.
    expect(css).not.toContain('--mi-cross-asset-observations-width')
    expect(css).not.toMatch(/\.mi-cross-asset__observations\s*\{/)
    // 图框是**单列**：绘图区一个人占满整格（2026-11-27）。上一版沿用自绘版的「轴宽 62px + 1fr」两列，
    // 图交给 ECharts 之后格子里只剩一个孩子，网格把它摆进第一列：绘图区 62px 宽，而 ECharts 的
    // grid(left 46 + right 16) 正好吃成 0——用户真机看到「只有左边一排百分比，一条线都没有」。
    expect(css).toMatch(/\.mi-cross-asset__chart-frame \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
    expect(css).not.toContain('--mi-cross-asset-axis-width')
    // 自绘版的手写浮层与竖轴/刻度/零线类随 ECharts 一起删干净了（浮层翻边现在归 `tooltip.confine`），
    // 死 CSS 不许留着当判据。
    expect(css).not.toMatch(/\.mi-cross-asset__tooltip/)
    expect(css).not.toMatch(/\.mi-cross-asset__(y-axis|ticks|crosshair|zero)\b/)
    expect(css).not.toContain('overflow: hidden')
    // 五条线的颜色归调色板（`--mi-dashboard-chart-*`，`cryptoDashboard.css` 是唯一 owner），面板只命名；
    // 两两分得清那条规则由 `crossAssetChartPalette.test.ts` 按数值断言。
    expect(css).toContain('--mi-cross-asset-btc: var(--mi-dashboard-chart-btc)')
    expect(css).toContain('--mi-cross-asset-gold: var(--mi-dashboard-chart-gold)')
    // The return chart is sized to sit level with the status column, and the plot and empty state
    // must keep consuming the token.
    // 窄档（单栏）地板 150：五条线的浮层要 157，栏高 150 + 刻度 30 = 180、可用 164 才装得下；
    // 同时单栏绘图区约 538 宽，100 那版 538×88 ≈ 6.1:1 把五条归一曲线压成一条带。
    expect(css).toContain('--mi-cross-asset-chart-height: 150px')
    // 宽档地板沿用既有 116（2026-11-23 定的：不新造数字，行高改了之后块高由行数决定）。
    expect(css).toContain('--mi-cross-asset-chart-height-wide: 116px')
    // The plot's height is the grid row's, not a constant: the status table beside it sets how tall the
    // row is, and the chart has to end on the same line. The tokens are floors under the frame, so a
    // future edit that puts a fixed height back on the plot fails here rather than in a screenshot.
    expect(css).toContain('min-height: var(--mi-cross-asset-chart-height)')
    expect(css).toContain('min-height: var(--mi-cross-asset-chart-height-wide)')
    expect(css).toContain('[data-cross-asset-region="chart"] { display: flex; flex-direction: column; height: 100%')
    expect(css).not.toMatch(/\.mi-cross-asset__plot \{[^}]*height: var\(/)
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(css).toContain('--mi-cross-asset-text: var(--text)')
    expect(css).toContain('--mi-cross-asset-surface: var(--surface)')
    expect(css).not.toContain('border-top-style: dashed')
    expect(css).not.toContain('border-top-style: dotted')
    expect(css).toContain('minmax(0, var(--mi-cross-asset-quote-wide))')
    expect(css).toContain('box-sizing: border-box')
    // 高度怎么分（用户 2026-11-23：行太高，要矮一点）：**行高固定 44，整行没有下限，图吃剩下的余量**。
    // 夹具在容器 1164（＝1280 窗口）上量的：
    //   五行：行高全是 44，表 240.5，整行 280.5，图框 183.5（绘图区 171.5）
    //   四行：行高全是 44，表 196.5，整行 236.5，图框 139.5（绘图区 127.5）
    //   三行：行高全是 44，表 152.5，整行 213（图框吃 116 的地板，绘图区 104）
    // 四行与五行的行高逐行相同（差 0px）——行不再随总高度被拉开；上一版是给整行加 342/330 的下限，
    // 四行分下来每行 80 上下，才是用户截图的形状。
    expect(css).not.toMatch(/\.mi-cross-asset__body \{[^}]*min-height/)
    expect(css).toContain('--mi-cross-asset-chart-height-wide: 116px')
    // 2026-12-09 用户「内容区太挤」后按 ui-rules §5 抬到 44（列表行单档；40 无出处）。
    expect(css).toMatch(/\.mi-cross-asset__status-table tbody tr \{ height: 44px; \}/)
    // 表不许吃余量（`flex: 1` 会把行拉松）。
    expect(css).toMatch(/\.mi-cross-asset__status-table \{[^}]*flex: none/)
    // 表下面那句「已闭合涨跌 · 最后一根已收盘 K 线 …」已删（用户 2026-11-24：废话、而且那是纳指那一行
    // 自己的收盘时刻，挂在整张表下面说「谁的」不清楚）。连它那条只把它压到栏底的规则一起收掉。
    expect(css).not.toMatch(/\.mi-cross-asset__quote > small/)
    // 图框地板要能生效：svg 必须脱离文档流，否则它拿 viewBox 的 1000×200 内在比例（宽 × 0.2）
    // 把地板整个盖过去（界面设计 2026-11-23 探到的那处）。
    // 绘图区现在是 ECharts（SVG renderer）：容器绝对铺满，svg 由库自己定宽高——它的内在比例不再能盖过地板。
    expect(css).toMatch(/\.mi-cross-asset__plot-canvas \{[^}]*position: absolute;[^}]*inset: 0/)
    // svg 的宽高交给库去量：铺成 100% 会把「量错尺寸」画成「差不多对」——上一版写死 200 高，
    // 图框地板是 116/150，库按 200 排版、svg 又被拉回 100%，刻度就是这么被压扁的。
    expect(css).not.toMatch(/\.mi-cross-asset__plot-canvas svg/)
    // 名字住在**图上方那条带子**里（用户 2026-11-28：名字画在曲线上会盖住走势），常驻、不等 hover：
    // 带子与药丸各一条规则，字号与组件里的宽度估算同一个数；曲线区里只剩竖线标记。
    expect(css).toMatch(/\.mi-cross-asset__event-labels \{[^}]*position: relative/)
    expect(css).toMatch(/\.mi-cross-asset__event-label \{[^}]*font-size: 11px/)
    expect(css).not.toMatch(/\.mi-cross-asset__event-label \{[^}]*display: none/)
    expect(css).toMatch(/\.mi-cross-asset__event-label \{[^}]*color: var\(--mi-cross-asset-text\)/)
    expect(EVENT_LABEL_FONT_PX).toBe(11)
    // 颜色分两类（用户 2026-11-27）：一级指标红、期权到期蓝。竖线自己一个色号，药丸的边框跟着类别走，
    // 字色仍是中性——字染红会被读成「这条发布出事」，而它讲的只是类别。
    expect(css).toContain('.mi-cross-asset__event-line[data-kind="release"] { --mi-cross-asset-event-color: var(--danger); }')
    expect(css).toContain('.mi-cross-asset__event-line[data-kind="expiry"] { --mi-cross-asset-event-color: var(--info-mark); }')
    expect(css).toMatch(/\.mi-cross-asset__event-line \{[^}]*var\(--mi-cross-asset-event-color\)/)
    expect(css).toMatch(/\.mi-cross-asset__event-label\[data-kind="expiry"\] \{[^}]*border-color: var\(--info-mark\)/)
    expect(css).toMatch(/\.mi-cross-asset__plot \{[^}]*position: relative/)
    // 单栏（<800）没有旁边那张图，图框地板仍是 100：不写规则。
    expect(css).not.toMatch(/@container mi-cross-asset \(min-width: 720px\)/)
    // 浮层按**图框 + 刻度**这一栏定位与限高，不按绘图区（用户 2026-11-23：五行裁 3、四行 25、三行 27）。
    // 那一栏必须自己成定位祖先并且继续吃余量，否则 `max-height: 100%` 又落回绘图区。
    expect(css).toMatch(/\.mi-cross-asset__chart-area \{[^}]*position: relative/)
    expect(css).toMatch(/\.mi-cross-asset__chart-area \{[^}]*flex: 1/)
  })

  it('withholds the reading lines without deleting the copy they are written from', async () => {
    // The reader asked for the rule explanation to be a later piece of work. Withheld, not removed:
    // both lines are still in both locales, so bringing the block back is not a rewrite — and it has
    // to come back **outside** the conclusion block, which is what lets a reader tell the product
    // explaining the figure from the model judging it. (The block never had a rule of its own in the
    // panel's CSS; it is styled by the panel's own paragraph rhythm, which stays put.)
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const client = { acquire: async () => ({ state: 'unavailable' }), query: async () => ({ state: 'unavailable' }), release: vi.fn() }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      expect(host.querySelector('[data-cross-asset-region="reading"]')).toBeNull()
      // 只断言"没有那个 data 属性"是不够的（评审 be5e5e55 的 ⑧：不带属性地把它加回来就能绕过）。
      // 读法那两行的文案不含占位符，所以直接断言"它的句子不在渲染结果里"。
      for (const locale of ['zh-CN', 'en-US'] as const) {
        const withheld = marketWatchText[locale].pages.intelligence.portal.dashboard.crossAsset
        expect(host.textContent, locale).not.toContain(withheld.readingEvent)
      }
      for (const locale of ['zh-CN', 'en-US'] as const) {
        const copy = marketWatchText[locale].pages.intelligence.portal.dashboard.crossAsset
        expect(copy.readingMarket.length).toBeGreaterThan(0)
        expect(copy.readingEvent.length).toBeGreaterThan(0)
      }
    } finally { await act(async () => root.unmount()); host.remove() }
  })
  it('prints the reading the snapshot carries, and nothing when an older main process sends none', async () => {
    // The field is optional on the wire by design: a main process from before design 142 must still render
    // the panel — without the footnote — rather than failing the whole block closed.
    const now = Date.parse('2026-09-14T12:00:00.000Z')
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const base = createCrossAssetSnapshotQuery({ now: () => now, store: { revision: 0, queryAt: () => [] },
      live: () => ({ state: 'limited', quotes: { index: { state: 'stale', price: '712.30', tradedAtMs: now, receivedAtMs: now }, btc: { state: 'missing' }, eth: { state: 'missing' } } }) }).query({ range: '24h' })
    const withReading = { ...base, reading: {
      state: 'judged', window: '24h', scenario: 'risk-off',
      legs: [{ leg: 'dxy', direction: 'up', returnPercent: 0.42 }, { leg: 'gold', direction: 'up', returnPercent: 0.86 },
        { leg: 'index', direction: 'down', returnPercent: -1.12 }, { leg: 'btc', direction: 'down', returnPercent: -1.84 }],
      refuted: [{ scenario: 'discount-rate', leg: 'gold' }],
      correlation: { state: 'available', value: 0.68, sampleCount: 288, expectedCount: 288, window: '24h', interval: '5m' },
      relativeReturns: { btcMinusIndex: -0.72, ethMinusBtc: -0.47 }, notices: ['index-proxy']
    } } as never
    // 旧主进程的形状是"**没有**这个键"，而不是"键存在但为 undefined"：后者会被线协议直接拒收
    // （评审 2f774501 的探针），拿它当"兼容用例"等于在测一个永远不会从 wire 上来的形状。
    expect(parseCrossAssetSnapshot({ ...base, reading: undefined })).toBeUndefined()
    // `base` 本身带着一条 refusal 判读（服务侧每次 current 查询都会给），所以"旧主进程没有这个键"必须
    // 真的把键去掉——此前用 `base` 当反例，等于在测一个仍然有判读的快照。
    const { reading: omitted, ...withoutReading } = base as Record<string, unknown>
    void omitted
    for (const [snapshotValue, expected] of [[parseCrossAssetSnapshot(withReading)!, true], [parseCrossAssetSnapshot(withoutReading)!, false]] as const) {
      expect(snapshotValue, 'wire').toBeDefined()
      const host = document.createElement('div'); document.body.append(host)
      const root = createRoot(host)
      const client = { acquire: async () => ({ state: 'active', leaseId: 'test-lease', expiresAt: Date.now() + 30_000 }),
        query: async () => snapshotValue, release: vi.fn(async () => ({ state: 'released' })) }
      try {
        await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
        const line = host.querySelector('[data-cross-asset-region="reading"]')
        expect(line === null, String(expected)).toBe(!expected)
        if (expected) {
          expect(line?.textContent).toContain(text.reading.scenarios['risk-off'])
          expect(host.querySelector('[data-reading-correlation]')?.textContent).toContain('24h·5m')
        }
      } finally { await act(async () => root.unmount()); host.remove() }
    }
  })

  it('offers every window the contract declares', async () => {
    const now = Date.parse('2026-09-14T12:00:00.000Z')
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const asked: string[] = []
    const snapshot = createCrossAssetSnapshotQuery({ now: () => now, store: { revision: 0, queryAt: () => [] },
      live: () => ({ state: 'limited', quotes: { index: { state: 'missing' }, btc: { state: 'missing' }, eth: { state: 'missing' } } }) }).query({ range: '24h' })
    const client = { acquire: async () => ({ state: 'active', leaseId: 'test-lease', expiresAt: Date.now() + 30_000 }),
      query: async (input: { range: string }) => { asked.push(input.range); return snapshot },
      release: vi.fn(async () => ({ state: 'released' })) }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      // 选项直接来自契约：手抄一份清单就会漏掉后来加的窗口。平台分段把整组当一个
      // `role="group"`、每项一个 `aria-pressed` 按钮，一次 Tab 进组。
      const group = host.querySelector('[role="group"][aria-label]')
      expect(group?.getAttribute('aria-label')).toBe(text.rangeLabel)
      expect([...group!.querySelectorAll('button')].map(node => node.textContent)).toEqual(['1H', '24H', '7D'])
      expect([...group!.querySelectorAll('button')].filter(node => node.getAttribute('aria-pressed') === 'true')).toHaveLength(1)
      expect(asked).toEqual(['24h'])
    } finally { await act(async () => root.unmount()); host.remove() }
  })

})

describe('首次进入的状态顺序', () => {
  const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset

  /** 可控的租约/查询：让「读取还没回来」变成一个能断言的时刻，而不是靠肉眼看有没有闪。 */
  function deferredClient(): {
    client: Record<string, unknown>
    resolveQuery: (value: unknown) => void
    rejectQuery: (error: Error) => void
  } {
    let resolveQuery!: (value: unknown) => void
    let rejectQuery!: (error: Error) => void
    const pending = new Promise((resolve, reject) => { resolveQuery = resolve; rejectQuery = reject })
    return {
      client: {
        acquire: async () => ({ state: 'active', leaseId: 'lease', expiresAt: Date.now() + 30_000 }),
        renew: async () => ({ state: 'active' }),
        query: () => pending,
        refresh: async () => ({ state: 'refreshed' }),
        release: async () => ({ state: 'released' })
      },
      resolveQuery,
      rejectQuery
    }
  }

  async function mount(client: Record<string, unknown>): Promise<HTMLElement> {
    const host = document.createElement('div'); document.body.append(host)
    await act(async () => createRoot(host).render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
    return host
  }

  it('shows only the waiting state while the first read is still in flight', async () => {
    const { client } = deferredClient()
    const host = await mount(client)
    for (let tick = 0; tick < 6; tick += 1) await act(async () => { await Promise.resolve() })
    // 还没 settle：屏幕上不许出现任何「失败/没有」的视图，也不许出现一个可点的重试。
    expect(host.querySelector('.state-view--error')).toBeNull()
    expect(host.querySelector('.state-view')).toBeNull()
    expect(host.textContent).not.toContain(text.unavailable)
    expect(host.querySelector('[aria-label]')).not.toBeNull()
    host.remove()
  })

  it('keeps the chart and names the previous readings when a later read fails', async () => {
    // 有数据之后的失败不许退回错误屏：图还在，另起一行说明这是上一次的读数。
    const snapshot = { schemaVersion: 1, servedAt: '2026-10-14T12:00:00.000Z', asOf: '2026-10-14T12:00:00.000Z',
      analysisEnd: '2026-10-14T12:00:00.000Z', range: '24h', mode: 'current', sourceState: 'live', windowStart: '2026-10-14T11:00:00.000Z',
      historyCoverage: { index: { count: 12, expectedCount: 13 }, btc: { count: 12, expectedCount: 13 }, eth: { count: 12, expectedCount: 13 } },
      curves: { index: [], btc: [], eth: [] },
      closedReturns: { index: { '5m': { state: 'unavailable', reason: 'missing' }, '15m': { state: 'unavailable', reason: 'missing' }, '1h': { state: 'unavailable', reason: 'missing' }, '4h': { state: 'unavailable', reason: 'missing' }, '24h': { state: 'unavailable', reason: 'missing' } },
        btc: { '5m': { state: 'unavailable', reason: 'missing' }, '15m': { state: 'unavailable', reason: 'missing' }, '1h': { state: 'unavailable', reason: 'missing' }, '4h': { state: 'unavailable', reason: 'missing' }, '24h': { state: 'unavailable', reason: 'missing' } },
        eth: { '5m': { state: 'unavailable', reason: 'missing' }, '15m': { state: 'unavailable', reason: 'missing' }, '1h': { state: 'unavailable', reason: 'missing' }, '4h': { state: 'unavailable', reason: 'missing' }, '24h': { state: 'unavailable', reason: 'missing' } } },
      correlations: { indexBtc: { state: 'unavailable', reason: 'missing' }, indexEth: { state: 'unavailable', reason: 'missing' } },
      relativeReturns: { btcMinusIndex: null, ethMinusBtc: null }, indexSource: 'unavailable' }
    let calls = 0
    const client = {
      acquire: async () => ({ state: 'active', leaseId: 'lease', expiresAt: Date.now() + 30_000 }),
      renew: async () => ({ state: 'active' }),
      release: vi.fn(async () => ({ state: 'released' })),
      refresh: vi.fn(async () => ({ state: 'accepted' })),
      query: vi.fn(async () => (++calls === 1 ? snapshot : { state: 'unavailable' }))
    }
    vi.useFakeTimers()
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      for (let tick = 0; tick < 4; tick += 1) await act(async () => { await Promise.resolve() })
      expect(host.querySelector('[data-cross-asset-stale]')).toBeNull()
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
      expect(host.querySelector('[data-cross-asset-stale]')?.textContent).toBe(text.staleRead)
      expect(host.querySelector('.state-view--error')).toBeNull()
      expect(host.textContent).toContain(text.chart)
    } finally { vi.useRealTimers(); await act(async () => root.unmount()); host.remove() }
  })

  it('turns a genuinely failed first read into a kept table with one retry in the title row', async () => {
    // A read that keeps failing is terminal after the ladder — otherwise "not ready yet" would be
    // a spinner that never ends.
    const client = {
      acquire: async () => ({ state: 'active', leaseId: 'lease', expiresAt: Date.now() + 30_000 }),
      renew: async () => ({ state: 'active' }),
      release: vi.fn(async () => ({ state: 'released' })), refresh: vi.fn(async () => ({ state: 'accepted' })),
      query: async () => { throw new Error('request failed') }
    }
    vi.useFakeTimers()
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel, { client: client as never, text })))
      await act(async () => { await vi.advanceTimersByTimeAsync(40_000) })
      // 结构留着：表头六列都在，五行行位都在，状态句在表头下第一行。
      expect(host.querySelectorAll('.mi-cross-asset__status-table thead th')).toHaveLength(6)
      expect(host.querySelectorAll('tr[data-status-row]')).toHaveLength(5)
      expect(host.querySelector('tbody[data-channel-state="unavailable"] td .mi-source-state[data-state="unreadable"]')).not.toBeNull()
      // 重试只有一颗，在标题行；图区不再自己画一块带重试的状态面。
      const retryLabel = productText['zh-CN'].pages.intelligence.portal.data.retry
      const actions = [...host.querySelectorAll('button')].map(button => button.textContent).filter(label => label === retryLabel)
      expect(actions).toHaveLength(1)
      expect(host.querySelector('.mi-cross-asset__header')?.textContent).toContain(retryLabel)
      expect(host.querySelector('[data-cross-asset-region="chart"] .state-view--error')).toBeNull()
    } finally { vi.useRealTimers(); await act(async () => root.unmount()); host.remove() }
  })

  it('keeps the lamp amber when only the cross-asset road is down and the macro legs still answer', async () => {
    // 版本对不上只说明这一条路不通：美元与黄金照常读数，整张卡不是全不通 → 黄，不是红。
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const asOf = '2026-09-14T12:00:00.000Z'
    const macro = {
      state: 'available', asOf, source: { enabled: true, hasCredential: true }, readings: [
        { seriesId: 'dxy-synthetic', level: 101.42, atMs: Date.parse(asOf), returns: {}, synthetic: true },
        { seriesId: 'xau-usd', level: 3412.55, atMs: Date.parse(asOf), returns: {} }
      ], caveats: []
    }
    const client = { acquire: async () => ({ state: 'active', leaseId: 'lamp-lease', expiresAt: Date.now() + 30_000 }), query: async () => ({ state: 'unavailable', cause: 'contract' }), release: vi.fn(async () => ({ state: 'released' })) }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroSnapshot: macro as never, macroState: 'ready', text })))
      // 三条行情线不通、两条宏观腿通：部分不通 → 黄。旧判法看到一个契约失败就红。
      expect(host.querySelector('[data-card-status-light]')?.getAttribute('data-tone')).toBe('warn')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('does not turn the lamp green before any source has answered', async () => {
    // 绿＝所有依赖源都通、数据是新的。首读还在路上、宏观也在等，一个结果都没有：灯不许替这个
    // 还不存在的结论担保（灰＝还没有可判断的源），更不许先亮红黄。
    const { client } = deferredClient()
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroState: 'loading', text })))
      for (let tick = 0; tick < 6; tick += 1) await act(async () => { await Promise.resolve() })
      const tone = host.querySelector('[data-card-status-light]')?.getAttribute('data-tone')
      expect(tone).not.toBe('ok')
      expect(tone).toBe('muted')
    } finally { await act(async () => root.unmount()); host.remove() }
  })

  it('turns the same card red only when the macro legs are gone too', async () => {
    // 同样的跨资产失败，只是宏观这一路也没有有效答复：五行都拿不到数才是红。
    const host = document.createElement('div'); document.body.append(host)
    const root = createRoot(host)
    const text = marketWatchText['zh-CN'].pages.intelligence.portal.dashboard.crossAsset
    const client = { acquire: async () => ({ state: 'active', leaseId: 'lamp-lease', expiresAt: Date.now() + 30_000 }), query: async () => ({ state: 'unavailable', cause: 'contract' }), release: vi.fn(async () => ({ state: 'released' })) }
    try {
      await act(async () => root.render(createElement(ScopedCrossAssetObservationPanel,
        { client: client as never, macroState: 'unavailable', text })))
      expect(host.querySelector('[data-card-status-light]')?.getAttribute('data-tone')).toBe('bad')
    } finally { await act(async () => root.unmount()); host.remove() }
  })
})
