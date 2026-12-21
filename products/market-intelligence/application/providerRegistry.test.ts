import { describe, expect, it } from 'vitest'

import { activationGroupSourceViolations, type PanelId } from '@capabilities/data-sources'
import {agentRegistry, allSources, configuredProviderRegistry, getPanel, getProvider, getSource, panelRegistry } from '@capabilities/data-sources/browser'
import {createDefaultSourceProfile as createDefaultSourceProfileBase, resolveRuntimeConfig as resolveRuntimeConfigBase } from '@capabilities/data-sources'
import { sourceItemReader as productSourceItemReader } from '@capabilities/data-sources/browser'
import { configuredSourceProjectionInput as productSourceProjectionInput } from '@capabilities/data-sources/browser'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import {resolveSourceCapabilities as resolveSourceCapabilitiesBase } from '@capabilities/data-sources'
import {agentView as agentViewBase, countAgentGroups as countAgentGroupsBase, panelView as panelViewBase, settingsView as settingsViewBase } from '@capabilities/data-sources'

const providerRegistry = configuredProviderRegistry().providerRegistry
const sources = allSources()

function sourceIds(view: ReturnType<typeof settingsView>): string[] {
  return view.groups.flatMap((group) => group.providers.flatMap((provider) => provider.sources.map((source) => source.sourceId)))
}

function agentSourceIds(agentId: 'crypto' | 'stocks' | 'futures'): string[] {
  return agentView(agentId)?.groups.flatMap((group) => group.sources.map((source) => source.sourceId)) ?? []
}

function panelSourceIds(panelId: PanelId): string[] {
  return panelView(panelId)?.providers.flatMap((provider) => provider.sources.map((source) => source.sourceId)) ?? []
}

describe('provider registry contract', () => {
  it('hands the ETF reading to the new source and keeps the old one as its standby, without losing the calendar key', () => {
    const source = getSource('cryptoetf-etf-flows')
    expect(source?.collection).toBe('adapter')
    expect(source?.purposes).toEqual(['dashboard', 'briefing'])
    // 2026-11-17：主源打开手动采集（用户要「手动补一次」），走的是产品自己的 ETF 刷新。
    expect(source?.capabilities).toEqual({ runNow: 'job', testConnection: true })
    // The four-state line follows an explicit flag, so it no longer doubles as a switch lock.
    expect(getProvider('cryptoetf')?.credentialStateLine).toBe(true)
    expect(getProvider('cryptoetf')?.category).toBe('crypto')
    // 备源（用户 2026-11-17「旧源给我加回来，互相补充，新的覆盖旧的」）：重新声明 ETF 净流、
    // 按作业采；两个都开着不再冲突——优先级由刷新链的解析器决定（主源 CryptoETF 在前）。
    const standby = getSource('0xrouter-aggregate-provider')
    expect(standby?.collection).toBe('job')
    expect(standby?.purposes).toEqual(['dashboard', 'briefing'])
    expect(standby?.provides).toEqual(['etf-net-flow'])
    expect(standby?.maintenanceOnly ?? false).toBe(false)
    expect(getProvider('0xrouter')?.credentialSourceId).toBe('0xrouter-aggregate-provider')
    const definition = getIntelligenceSourceDefinition('cryptoetf-etf-flows')!
    const config = resolveRuntimeConfig({
      definition,
      profile: { ...createDefaultSourceProfile(definition), enabled: true, credentialRef: 'cryptoetf-etf-flows-credentials' }
    })
    // Switched on with a key, the generic runtime arms it on the fixed ten-minute cadence.
    expect(config.enabled).toBe(true)
    expect(config.pollingIntervalSec).toBe(10 * 60)
  })

  /**
   * 四态那一行只由这一个标记决定（产品 §3.7）：标记落在注册表，组件里不按 providerId 特判。
   * 判据不是「只有某一个 provider」，而是**带标记的 provider 必须真是「只验证密钥、还不采集」**——
   * 标记一旦被当成装饰挂在会采集的源上，那一行就会对读者说「本版不采集数据」的假话。
   */
  it('declares the ETF fact on exactly the two sources that can serve it', () => {
    const claimants = allSources().filter((source) => source.provides?.includes('etf-net-flow') === true)
    expect(claimants.map((source) => source.sourceId).sort()).toEqual(['0xrouter-aggregate-provider', 'cryptoetf-etf-flows'])
  })

  it('keeps the verification-only marker only on providers that still collect nothing', () => {
    const verified = providerRegistry.filter((provider) => provider.notice === 'verification-only')
    /* 原来守的是「只验证密钥的源不许被排期」。CryptoETF 切换后真的采集了，所以它必须摘掉这个标记——
       这条断言接替旧判据：标记只允许出现在不采集的 provider 上，采集源一律不许带。 */
    expect(verified.map((provider) => provider.providerId)).not.toContain('cryptoetf')
    for (const provider of verified) {
      for (const source of provider.sources) {
        expect(source.collection, `${provider.providerId}:${source.sourceId}`).toBe('none')
        expect(source.capabilities?.testConnection, `${provider.providerId}:${source.sourceId}`).toBe(true)
      }
    }
  })

  it('keeps every source id unique', () => {
    const ids = sources.map((source) => source.sourceId)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('assigns each source to an existing provider and category', () => {
    for (const source of sources) {
      const provider = getProvider(source.providerId)
      expect(provider, source.sourceId).toBeDefined()
      expect(provider?.category).toBeTruthy()
      expect(source.agents.length).toBeGreaterThan(0)
    }
  })

  it('keeps every panel inside the agents that own its sources', () => {
    for (const source of sources) {
      for (const panelId of source.panels) {
        const panel = getPanel(panelId)
        expect(panel, `${source.sourceId} -> ${panelId}`).toBeDefined()
        expect(source.agents, `${source.sourceId} -> ${panelId}`).toContain(panel?.agentId)
      }
    }
    for (const panel of panelRegistry) {
      expect(agentRegistry.some((agent) => agent.agentId === panel.agentId)).toBe(true)
    }
  })

  /**
   * 「待接入」= 读者手里没有这个源：不能开、不能立即采、不出现采集控件。
   *
   * **但它可以在后台被产品自有作业采集**（双写阶段就是这样：`visibility: 'pending'` + `collection: 'job'`）。
   * 这条以前一刀切要求 `collection === 'none'`，把「界面锁着、后台在采」判成了违规；真正的违规只有一种：
   * `collection: 'adapter'` —— 那是通用适配器按读者的开关在跑，界面上却看不到任何开关。
   */
  it('keeps pending sources out of the reader hands, whichever scheduler collects them', () => {
    for (const source of sources.filter((item) => item.visibility === 'pending')) {
      expect(source.collection, source.sourceId).not.toBe('adapter')
      expect(resolveSourceCapabilities(source).canEnable, source.sourceId).toBe(false)
      expect(resolveSourceCapabilities(source).canRunNow, source.sourceId).toBe(false)
    }
  })

  it('keeps activation groups pointed at real sources', () => {
    const offenders = activationGroupSourceViolations({
      agents: agentRegistry,
      panels: panelRegistry,
      knownSourceIds: sources.map((source) => source.sourceId)
    })
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('derives the crypto card group count instead of hardcoding it', () => {
    // 9 = 原来 7 组 + 2026-11-22 给合并卡右半开的 `options-skew` + 2026-12-07 给合约拥挤度开的
    // `futures-crowding`（同样最弱一档 `optional`：只进图、不进六问快照）。
    expect(countAgentGroups('crypto')).toBe(9)
    expect(countAgentGroups('stocks')).toBe(0)
    expect(countAgentGroups('futures')).toBe(0)
  })
})

describe('source projections', () => {
  it('keeps the settings inventory a superset of every agent', () => {
    const settings = new Set(sourceIds(settingsView()))
    for (const agent of agentRegistry) {
      for (const sourceId of agentSourceIds(agent.agentId)) {
        expect(settings.has(sourceId), `${agent.agentId}/${sourceId}`).toBe(true)
      }
    }
  })

  it('exposes provider websites and the 0xRouter invite link', () => {
    expect(getProvider('0xrouter')?.website).toBe('https://0xrouter.app/')
    expect(getProvider('0xrouter')?.signupUrl).toContain('invite=tangscsh')
    expect(getProvider('realmarketapi')?.signupUrl).toContain('via=Macrobay')
    expect(getProvider('fred')?.signupUrl).toContain('fred.stlouisfed.org')
    // 私有数据源的说明横幅是**注册表数据**（渲染层按类别找文案），组件里不出现源名。
    expect(getProvider('0xrouter')?.notice).toBe('private-data-source')
    expect(getProvider('realmarketapi')?.notice).toBeUndefined()
  })

  it('keeps every panel a subset of its agent', () => {
    for (const panel of panelRegistry) {
      const agentSources = new Set(agentSourceIds(panel.agentId))
      for (const sourceId of panelSourceIds(panel.panelId)) {
        expect(agentSources.has(sourceId), `${panel.panelId}/${sourceId}`).toBe(true)
      }
    }
  })

  it('does not duplicate providers or sources inside a view', () => {
    const views = [
      sourceIds(settingsView()),
      agentSourceIds('crypto'),
      panelSourceIds('dashboard'),
      panelSourceIds('economic-calendar')
    ]
    for (const ids of views) {
      expect(new Set(ids).size).toBe(ids.length)
    }
    for (const panelId of ['dashboard', 'economic-calendar'] as const) {
      const providers = panelView(panelId)?.providers.map((provider) => provider.providerId) ?? []
      expect(new Set(providers).size).toBe(providers.length)
    }
  })

  it('keeps 0xRouter in both panels: dashboard as the ETF standby, calendar as the three feeds', () => {
    /* 2026-11-17 用户改口（「旧源给我加回来，互相补充，新的覆盖旧的」）：0xRouter 的 ETF 源
       **恢复采集**、重新声明 `etf-net-flow`，作 CryptoETF 的备源。所以：
       - 看板面板里**有**它（ETF 那一格的备源行）；
       - 日历面板里仍有那三条，能开关、能被读到启用状态；
       - ETF 那条不再是「维护用」：有作业、可单跑、密钥可测。 */
    expect(panelView('dashboard')?.providers.some((provider) => provider.providerId === '0xrouter')).toBe(true)
    expect(panelView('economic-calendar')?.providers.some((provider) => provider.providerId === '0xrouter')).toBe(true)
    const router = providerRegistry.find((provider) => provider.providerId === '0xrouter')
    expect(router?.sources.map((source) => source.sourceId)).toEqual([
      'macro-calendar-0xrouter-economic-data',
      'macro-calendar-0xrouter-financial-events',
      'macro-calendar-0xrouter-central-bank-activities',
      '0xrouter-aggregate-provider',
      // 2026-12-07：合约拥挤度两条，只进图、不进六问快照；按需读，没有采集作业。
      '0xrouter-futures-long-short-ratio',
      '0xrouter-futures-liquidation-map',
      // 2026-12-08：驾驶舱三组读数（爆仓流 / 仓位与量能流 / 链上大户），同样按需读、无作业。
      '0xrouter-futures-liquidation-flow',
      '0xrouter-futures-positioning-flows',
      '0xrouter-hyperliquid-whales'
    ])
    for (const source of router?.sources.slice(0, 3) ?? []) {
      expect(source.purposes).toEqual(['calendar'])
      expect(source.collection).toBe('job')
      expect(source.visibility).not.toBe('hidden')
    }
    expect(router?.sources[3]).toMatchObject({ collection: 'job', purposes: ['dashboard', 'briefing'], provides: ['etf-net-flow'], capabilities: { runNow: 'none', testConnection: true } })
    expect(router?.sources[3]?.maintenanceOnly ?? false).toBe(false)
    expect(router?.sources[3]?.visibility).not.toBe('hidden')
  })

  it('marks every proxy-only source as needing a proxy and leaves reachable sources unmarked', () => {
    // 判据是实测（2026-11-12：直连 vs 经本地代理对照），不是名单印象：
    // 直连 000、或只回一张边缘拦截页而拿不到可用响应的，算「需要代理」。
    const blocked = [
      'binance-announcements',
      'binance-api-updates',
      'binance-spot-market',
      'binance-futures-positioning',
      'okx-latest-announcements',
      'okx-api-announcements',
      'coingecko-market',
      'coindesk-rss',
      'thedefiant-rss',
      'cryptobriefing-rss',
      'panews-rss',
      'theblock-rss',
      'decrypt-rss',
      'cointelegraph-rss',
      'policy-path-market',
      'ethereum-foundation-blog',
      'coinbase-status',
      'kraken-status',
      'kraken-system-status',
      'solana-status',
      // 直连回 403 但那是边缘拦截，接口要经代理才通（读者 2026-11-12 确认）。
      '0xrouter-aggregate-provider',
      // 2026-11-19 实测：解析到 198.27.124.186，直连 6 s 超时 http=000（与群里报的 31.13.87.34 属时点差异）。
      'deribit-options'
    ]
    for (const sourceId of blocked) {
      expect(allSources().find((source) => source.sourceId === sourceId)?.requiresProxy, sourceId).toBe(true)
    }
    expect(panelView('dashboard')?.providers.find((provider) => provider.providerId === 'binance')?.sources
      .every((source) => source.requiresProxy === true)).toBe(true)

    // 直连就能拿回可用 HTTP 响应（含 401/403：那是缺钥匙/缺 UA）的一律不标。
    /* 直连可达、**不要**标代理的源。CryptoETF 是实测进来的（2026-11-13：绕开代理直连 200、
       2.2 秒、路由走 en0 物理网卡），不是「忘了标」——别为了跟币安/OKX 视觉统一补上它。 */
    const reachable = [
      /* Narwhal：2026-11-13 实测直连 200（上海电信、无代理），不带 key 401 → 不该挂 VPN 标签。 */
      'macro-calendar-narwhal-economic-data',
      'macro-calendar-narwhal-financial-events',
      'macro-calendar-narwhal-central-bank-activities',
      'cryptoetf-etf-flows', 'defillama-stablecoins', 'defillama-tvl',
      'fred-rates-liquidity', 'alternative-fear-greed', 'federal-reserve-rss', 'cftc-rss',
      'sec-rss', 'bls-economic-series', 'bea-economic-series', 'treasury-fiscal-data',
      'twelve-data-market', 'realmarketapi-market', 'github-releases'
    ]
    for (const sourceId of reachable) {
      expect(allSources().find((source) => source.sourceId === sourceId)?.requiresProxy, sourceId).toBeUndefined()
    }
    expect(providerRegistry.filter((provider) => provider.sources.some((source) => source.requiresProxy)).map((provider) => provider.providerId))
      .toEqual(['policy-path', 'binance', 'okx', 'coingecko', 'deribit', 'coindesk', 'thedefiant', 'cryptobriefing', 'panews', 'theblock', 'decrypt', 'cointelegraph', 'ethereum-foundation', '0xrouter', 'coinbase', 'kraken', 'solana'])
  })

  it('names the provider credential source even in a panel that does not list it', () => {
    /* 换源后这条判据跟着搬家：Narwhal 的密钥锚在 `-economic-data`，而日历面板列的就是三条 feed；
       锚那条不在面板里也要能说出来，否则密钥框整个不见。 */
    const calendar = panelView('economic-calendar')?.providers.find((provider) => provider.providerId === 'narwhal')
    expect(calendar?.sources.map((source) => source.collection)).toEqual(['job', 'job', 'job', 'job'])
    expect(calendar?.credentialSourceId).toBe('macro-calendar-narwhal-economic-data')
  })

  it('hides hidden sources unless they are enabled', () => {
    const hidden = sourceIds(settingsView())
    expect(hidden).not.toContain('fred')
    expect(sourceIds(settingsView({ enabledById: { fred: true } }))).toContain('fred')
  })

  it('counts provider and source totals from the registry', () => {
    const view = settingsView()
    expect(view.counts.total).toBe(sourceIds(view).length)
    expect(providerRegistry.length).toBeGreaterThan(0)
    expect(panelRegistry.length).toBe(2)
  })

  it('lists the treasury daily close as an operable macro row in the settings view', () => {
    /* 用户 2026-12-13 追加：新源必须同时出现在配置页上。这里断的是投影行本身——「宏观」组下看得见、
       不再是 pending 徽记、带开关可写的能力（单跑 / 测连接），不是只断注册表里有一个 id。 */
    const macro = settingsView().groups.find((group) => group.category === 'macro')
    const row = macro?.providers.find((provider) => provider.providerId === 'treasury')
      ?.sources.find((source) => source.sourceId === 'treasury-fiscal-data')
    expect(row).toBeTruthy()
    expect(row?.visibility).toBe('visible')
    expect(row?.capabilities).toMatchObject({ runNow: 'adapter', testConnection: true })
    expect(row?.summaryKey).toBe('settings.intelligenceSources.sourceSummary.treasury-fiscal-data')
    expect(row?.panels).toContain('dashboard')
  })
})

const createDefaultSourceProfile = (definition: Parameters<typeof createDefaultSourceProfileBase>[0]) =>
  createDefaultSourceProfileBase(definition, productSourceItemReader)
const resolveRuntimeConfig = (input: Parameters<typeof resolveRuntimeConfigBase>[0]) =>
  resolveRuntimeConfigBase(input, productSourceItemReader)
const resolveSourceCapabilities = (source: Parameters<typeof resolveSourceCapabilitiesBase>[0]) =>
  resolveSourceCapabilitiesBase(source, getProvider(source.providerId))
const settingsView = (
  state: Parameters<typeof settingsViewBase>[0] = {},
  input: Parameters<typeof settingsViewBase>[1] = productSourceProjectionInput()
) => settingsViewBase(state, input)
const agentView = (
  agentId: Parameters<typeof agentViewBase>[0],
  state: Parameters<typeof agentViewBase>[1] = {},
  input: Parameters<typeof agentViewBase>[2] = productSourceProjectionInput()
) => agentViewBase(agentId, state, input)
const panelView = (
  panelId: Parameters<typeof panelViewBase>[0],
  state: Parameters<typeof panelViewBase>[1] = {},
  input: Parameters<typeof panelViewBase>[2] = productSourceProjectionInput()
) => panelViewBase(panelId, state, input)
const countAgentGroups = (
  agentId: Parameters<typeof countAgentGroupsBase>[0],
  input: Parameters<typeof countAgentGroupsBase>[1] = productSourceProjectionInput()
) => countAgentGroupsBase(agentId, input)
