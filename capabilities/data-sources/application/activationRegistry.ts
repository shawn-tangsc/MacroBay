import type { AgentDefinition, PanelDefinition } from './providerRegistryTypes'

/**
 * **面板与激活分组**：哪些 agent 在跑、它按什么分层暖哪些源。
 *
 * 与来源定义表分开，是因为读者是两拨人：改源的人看生成物 `sourceRegistry`（这个源采什么、
 * 给谁看），改激活策略的人看这里（这个 agent 第一优先要哪几个源）。合成一张表时，
 * 改一档 tier 要在两百多行源定义里找，改一个源又要翻过整张分组表。
 *
 * 站点底座不 import 其他能力包：源项 id 按静态数据写在这里（与文件里其余源 id 同法）。
 * 它们是否仍指向真实源，由 `activationGroupSourceViolations` 守卫核对；装配层用生成注册表的
 * 真实源集合跑这条守卫（产品 `providerRegistry.test.ts`）。
 */

export const panelRegistry: readonly PanelDefinition[] = [
  { panelId: 'dashboard', agentId: 'crypto', displayName: 'Crypto dashboard' },
  { panelId: 'economic-calendar', agentId: 'crypto', displayName: 'Economic calendar' }
]

export const agentRegistry: readonly AgentDefinition[] = [
  {
    agentId: 'crypto',
    displayName: 'Crypto Market Analyst',
    activation: 'available',
    groups: [
      { groupId: 'fear-greed', agentId: 'crypto', tier: 'required', sourceIds: ['alternative-fear-greed'] },
      /* 看板合并卡的右半（BTC 期权偏斜）。分组只为满足「面板源必须在 agent 里」这条判据，
         给最弱一档 `optional`；分析快照不读它（`marketAnalysisContextQuery` 0 处引用）。 */
      { groupId: 'options-skew', agentId: 'crypto', tier: 'optional', sourceIds: ['deribit-options'] },
      { groupId: 'spot-momentum', agentId: 'crypto', tier: 'required', sourceIds: ['binance-spot-market', 'coingecko-market', 'cryptoetf-etf-flows', '0xrouter-aggregate-provider', 'realmarketapi-market', 'twelve-data-market'] },
      { groupId: 'funding-rate', agentId: 'crypto', tier: 'required', sourceIds: ['binance-futures-positioning'] },
      /* 合约拥挤度（2026-12-07）：只进图、不进六问快照，所以挂最弱一档 `optional`——
         「面板源必须在 agent 里」这条判据要满足，但它不是分析快照的输入。 */
      { groupId: 'futures-crowding', agentId: 'crypto', tier: 'optional', sourceIds: ['binance-futures-long-short-ratio', '0xrouter-futures-long-short-ratio', '0xrouter-futures-liquidation-map',
        '0xrouter-futures-liquidation-flow', '0xrouter-futures-positioning-flows', '0xrouter-hyperliquid-whales'] },
      {
        groupId: 'macro-calendar',
        agentId: 'crypto',
        tier: 'recommended',
        sourceIds: [
          'macro-calendar-fed',
          'macro-calendar-bea',
          'macro-calendar-bls',
          'macro-calendar-narwhal-economic-data',
          'macro-calendar-narwhal-financial-events',
          'macro-calendar-narwhal-central-bank-activities',
          'macro-calendar-narwhal-holidays',
          /* 0xRouter 三条日历源：取自生成注册表 `providerSourceItems.0xrouter` 里 purposes 含
             calendar 的三条（原由产品 `zeroXRouterCalendarSourceIds` 现算；底座不 import 生成物，
             这里静态列下，由守卫核对仍指向真实源）。 */
          'macro-calendar-0xrouter-economic-data',
          'macro-calendar-0xrouter-financial-events',
          'macro-calendar-0xrouter-central-bank-activities',
          'macro-calendar-coinmarketcal',
          'federal-reserve-rss',
          'fred-rates-liquidity',
          'treasury-fiscal-data',
          'policy-path-market'
        ]
      },
      { groupId: 'stablecoin-defi', agentId: 'crypto', tier: 'recommended', sourceIds: ['defillama-stablecoins', 'defillama-tvl'] },
      {
        groupId: 'regulation-exchange',
        agentId: 'crypto',
        tier: 'recommended',
        sourceIds: [
          'sec-rss',
          'cftc-rss',
          'binance-announcements',
          'binance-api-updates',
          'okx-latest-announcements',
          'okx-api-announcements',
          'coinbase-status',
          'kraken-status',
          'kraken-system-status',
          'solana-status'
        ]
      },
      { groupId: 'industry-news', agentId: 'crypto', tier: 'optional', sourceIds: ['coindesk-rss', 'cointelegraph-rss', 'thedefiant-rss', 'cryptobriefing-rss', 'panews-rss', 'theblock-rss', 'decrypt-rss', 'ethereum-foundation-blog', 'cryptopanic', 'github-releases'] }
    ]
  },
  { agentId: 'stocks', displayName: 'Equities Market Analyst', activation: 'coming-soon', groups: [] },
  { agentId: 'futures', displayName: 'Futures Market Analyst', activation: 'coming-soon', groups: [] }
]

/**
 * 激活分组必须指向真实源：每个分组里点名的 sourceId 都必须在已知源列表里，每个面板的 agent
 * 必须在 agent 表里。返回违规清单（空即通过）；由装配层用生成注册表的真实源集合调用。
 */
export function activationGroupSourceViolations(input: Readonly<{
  agents: readonly AgentDefinition[]
  panels: readonly PanelDefinition[]
  knownSourceIds: readonly string[]
}>): string[] {
  const knownSources = new Set(input.knownSourceIds)
  const knownAgents = new Set(input.agents.map(agent => agent.agentId))
  const offenders: string[] = []
  for (const agent of input.agents) {
    for (const group of agent.groups) {
      for (const sourceId of group.sourceIds) {
        if (!knownSources.has(sourceId)) offenders.push(`${agent.agentId}/${group.groupId}/${sourceId}`)
      }
    }
  }
  for (const panel of input.panels) {
    if (!knownAgents.has(panel.agentId)) offenders.push(`panel:${panel.panelId}/${panel.agentId}`)
  }
  return offenders
}
