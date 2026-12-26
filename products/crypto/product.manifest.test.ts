import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => resolve(process.cwd(), '.tmp-manifest-guard') } }))

import { DAILY_BRIEFING_IPC_METHODS } from '@capabilities/briefing'
import { MACRO_INDICATOR_IPC_METHODS } from '@capabilities/event-watch'
import { CANDIDATE_IPC_METHODS, POST_BOARD_IPC_METHODS, POST_RUN_SOURCE_IPC_METHODS } from '@capabilities/we-media'
import { cryptoProductManifest } from './product.manifest'
import { capabilityTools } from '@capabilities/generated/capabilityTools'
import { INTELLIGENCE_EVENT_TOPICS } from '@capabilities/intelligence/browser'
import { productMenuEntries } from '@products/generated/shellRegistry'

describe('market-intelligence product manifest', () => {
  it('localizes the module display name shown by the shell', () => {
    expect(cryptoProductManifest.name).toEqual({
      'zh-CN': '数字货币',
      'en-US': 'Crypto'
    })
  })

  it('no longer contributes any platform settings section', () => {
    // 用户 2026-11-11：通用设置里不再显示产品配置；运行日志、通知、情报源三条页面全部撤下，
    // 内容改由产品自己的配置抽屉承载。抽屉的菜单集由 `settingsDrawerDeclaration` 守卫对齐。
    expect(cryptoProductManifest.shellContributions?.settingsSections).toEqual([])
  })

  it('keeps one blank intelligence page without removing existing intelligence capabilities', () => {
    expect(cryptoProductManifest.shellContributions?.menuPages).toEqual([
      {
        id: 'intelligence',
        title: { 'zh-CN': '数字货币', 'en-US': 'Crypto' },
        icon: 'radar',
        order: 10,
        // 首页已移到壳层内置页（`builtInWorkspacePages`），产品不再声明默认落点（用户 2026-12-15）。
        module: './desktop/pages/intelligence'
      },
      {
        // 戌狗 · 合约驾驶舱详情页：路由级页面，与抽屉共用同一份内容；隐藏页不进主菜单。
        id: 'perp-cockpit',
        title: { 'zh-CN': '戌狗 · 合约驾驶舱', 'en-US': 'Dog · Contract Cockpit' },
        icon: 'chart-candlestick',
        order: 20,
        hidden: true,
        capabilityId: 'derivatives',
        module: './desktop/pages/perp-cockpit'
      },
      {
        // 申猴 · 情报黑市：路由级页面，与殿里抽屉共用同一份 BazaarScreen；隐藏页不进主菜单。
        id: 'intelligence-bazaar',
        title: { 'zh-CN': '申猴 · 情报黑市', 'en-US': 'Monkey · Intelligence Bazaar' },
        icon: 'radar',
        order: 30,
        hidden: true,
        capabilityId: 'intelligence',
        module: './desktop/pages/intelligence-bazaar'
      },
      {
        // 巳蛇 · 新闻编辑部：路由级隐藏页，与殿里头像抽屉共用同一份 NewsroomScreen。
        id: 'we-media-newsroom',
        title: { 'zh-CN': '巳蛇 · 新闻编辑部', 'en-US': 'Snake · Newsroom' },
        icon: 'scroll-text',
        order: 50,
        hidden: true,
        capabilityId: 'we-media',
        module: './desktop/pages/we-media-newsroom'
      },
      {
        // 丑牛 · 事件工作台：路由级隐藏页，与殿里 full 抽屉共用同一份 OxWorkbenchScreen。
        id: 'ox-workbench',
        title: { 'zh-CN': '丑牛 · 事件工作台', 'en-US': 'Ox · Event Workbench' },
        icon: 'activity',
        order: 55,
        hidden: true,
        capabilityId: 'event-watch',
        module: './desktop/pages/ox-workbench'
      },
      {
        // 辰龙 · 事件工作台：路由级隐藏页，首页辰龙节点按 capabilityId 打开（辰龙属 macro-research）。
        id: 'dragon-workbench',
        title: { 'zh-CN': '辰龙 · 事件工作台', 'en-US': 'Dragon · Event Workbench' },
        icon: 'chart-candlestick',
        order: 60,
        hidden: true,
        capabilityId: 'macro-research',
        module: './desktop/pages/dragon-workbench'
      },
      {
        // 酉鸡 · 完整分析：唯一主入口是首页十二生肖殿酉鸡头像/节点；往期定调是同一隐藏页内的视图。
        id: 'rooster-analysis',
        title: { 'zh-CN': '酉鸡 · 完整分析', 'en-US': 'Rooster · Full analysis' },
        icon: 'chart-candlestick',
        order: 65,
        hidden: true,
        capabilityId: 'market-open',
        module: './desktop/pages/rooster-analysis'
      },
      {
        // 行情 K 线图表模块的测试菜单承载页：先挂 test 菜单引入，页面组件归 market-watch。
        id: 'market-kline-test',
        title: { 'zh-CN': '测试 · 行情 K 线', 'en-US': 'Test · Market K-line' },
        icon: 'chart-candlestick',
        order: 70,
        module: './desktop/pages/market-kline-test'
      }
    ])

    const pages = cryptoProductManifest.shellContributions?.menuPages ?? []
    const visible = pages.filter((page) => !('hidden' in page) || page.hidden !== true)
    expect(visible.map((page) => page.id)).toEqual(['intelligence', 'market-kline-test'])
    expect(visible.map((page) => page.title['zh-CN'])).toEqual(['数字货币', '测试 · 行情 K 线'])
    // 生成注册表已带上隐藏页，侧栏按 hidden 过滤后只剩数字货币（平台侧过滤，此处锁生成物）。
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.perp-cockpit')).toMatchObject({
      productId: 'crypto',
      hidden: true,
      capabilityId: 'derivatives',
      routePath: '/crypto/perp-cockpit'
    })
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.intelligence-bazaar')).toMatchObject({
      productId: 'crypto',
      hidden: true,
      capabilityId: 'intelligence',
      routePath: '/crypto/intelligence-bazaar'
    })
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.we-media-newsroom')).toMatchObject({
      productId: 'crypto',
      hidden: true,
      capabilityId: 'we-media',
      routePath: '/crypto/we-media-newsroom'
    })
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.ox-workbench')).toMatchObject({
      productId: 'crypto',
      hidden: true,
      capabilityId: 'event-watch',
      routePath: '/crypto/ox-workbench'
    })
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.dragon-workbench')).toMatchObject({
      productId: 'crypto',
      hidden: true,
      capabilityId: 'macro-research',
      routePath: '/crypto/dragon-workbench'
    })
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.rooster-analysis')).toMatchObject({
      productId: 'crypto',
      hidden: true,
      capabilityId: 'market-open',
      routePath: '/crypto/rooster-analysis'
    })
    expect(productMenuEntries.find((entry) => entry.id === 'crypto.market-kline-test')).toMatchObject({
      productId: 'crypto',
      routePath: '/crypto/market-kline-test'
    })
    expect(productMenuEntries
      .filter((entry) => entry.productId === 'crypto' && (!('hidden' in entry) || entry.hidden !== true))
      .map((entry) => entry.title['zh-CN'])).toEqual(['数字货币', '测试 · 行情 K 线'])

    const preservedMethods = [
      'intelligence.getDetail',
      'intelligence.getMonitoringScope',
      'intelligence.getOperationsHealth',
      'intelligence.getSentimentAggregates',
      'intelligence.getTimeline',
      'intelligence.getWorkspaceState',
      'intelligence.getWorkspaceTimeline',
      'intelligence.ingestEvent',
      'intelligence.retryItemAssessment'
    ]
    const serviceMethods = cryptoProductManifest.serviceRoutes.map(({ method }) => method)

    expect(serviceMethods).toEqual(expect.arrayContaining(preservedMethods))
  })

  it('does not declare a product settings drawer; settings live in capabilities/settings-hub', () => {
    // 用户 2026-12-19：设置抽屉归能力层 capabilities/settings-hub，产品只留打开/挂载入口；
    // 旧产品 7 屏菜单声明已删除，平台设置贡献保持空。
    expect(cryptoProductManifest.shellContributions?.settingsSections).toEqual([])
    expect(cryptoProductManifest.shellContributions).not.toHaveProperty('settingsDrawer')

    const sourceMethods = [
      'intelligenceSources.listDefinitions',
      'intelligenceSources.getPageState',
      'intelligenceSources.saveProfile',
      'intelligenceSources.setEnabled',
      'intelligenceSources.testCredentials',
      'intelligenceSources.testConnection',
      'intelligenceSources.runNow',
      'intelligenceSources.getHealth'
    ]
    const serviceMethods = cryptoProductManifest.serviceRoutes.map(({ method }) => method)

    expect(serviceMethods).toEqual(expect.arrayContaining(sourceMethods))
  })

  it('declares the macro indicator IPC method exactly once (one fact, one declaration)', () => {
    const declared = cryptoProductManifest.serviceRoutes
      .map((entry) => entry.method)
      .filter((method) => method === MACRO_INDICATOR_IPC_METHODS.read)
    expect(declared).toEqual([MACRO_INDICATOR_IPC_METHODS.read])
  })

  it('declares the bounded temporal context tool contract', () => {
    const tool = capabilityTools.find(item => item.toolName === 'get_market_analysis_context')?.metadata
    expect(tool).toMatchObject({
      handlerKey: 'get-market-analysis-context', readOnly: true,
      requiresTemporalBoundary: true, timeoutMs: 5_000, maxOutputBytes: 256 * 1024
    })
    expect(tool?.inputSchema).toMatchObject({ required: ['eventGroupId', 'asOf'] })
    expect(tool?.description).toContain('市场分析')
  })

  it('leaves explain_figure to the capability manifest instead of registering a second copy', () => {
    // 能力 manifest 已声明 explain_figure 的 tool + handler；产品旧目录再报一份会把元数据登记两次。
    expect(capabilityTools.some(tool => tool.toolName === 'explain_figure')).toBe(true)
  })

  it('allows only the approved read-only IPC clients in page composition and keeps portal components isolated', () => {
    const page = readFileSync(resolve(process.cwd(), 'products/crypto/desktop/pages/intelligence/index.tsx'), 'utf8')
    // The page composes these injected read-only clients and nothing else; each is named here so
    // another one cannot slip in without this list changing.
    // 页面现已不再 import 任何 `shared/ipc/*` 路径：格级启用客户端也改从
    // `@capabilities/data-sources/ui` 直接引用（只读 `read` / `readSelection`）。
    // `intelligenceSentimentOptionsCardClient` 只有一个 `query`：入参 `asOf` / `timeZone` /
    // `windowDays`，走 sentiment 能力的 `querySentimentOptionsCard`，
    // 读已落库的恐惧贪婪点与期权偏斜点、算好分位与方向后返回卡片 section——不写任何 store。
    // 列表顺序跟着页面 import 顺序，`toEqual` 因此能同时钉住「谁进了白名单」和「有没有别人混进来」。
    // `intelligenceMacroSeriesReadingsClient` 只有一个只读 `query`：按序列键与窗口读 FRED 日频收盘
    // （信用利差 / 美元供给），读口自带 available / unavailable + 理由码，渲染层不补 0、不插值。
    const approvedClients: string[] = []

    expect(page).not.toContain('AgentPortal')
    const imports = [...page.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(match => match[1])
    expect(imports.filter(path => /ipc\//.test(path))).toEqual(approvedClients)
    expect(imports).toContain('@capabilities/market-watch/ui')
    const approvedNames = approvedClients.map((client) => client.split('/').pop() ?? client)
    const withoutApprovedClients = page.split('\n')
      .filter(line => !approvedClients.some((client, index) => line.includes(client) || line.includes(approvedNames[index]!)))
      .join('\n')
    expect(withoutApprovedClients).not.toMatch(/intelligenceSourcesClient|window\.platform|service\/|\/service|ipc\/|node:|\bfetch\(|axios|WebSocket|require\s*\(/)
  })
})

/**
 * `MI-11-R22` A1 守卫 1：产品自己的发布常量必须全部出现在自己的 `eventTopics` 里。
 * 这是「加了话题忘了声明」的唯一防线——忘了声明的表现是任务建得成、永远不触发，
 * 不报错、不报警，只有这条守卫能立刻发现。
 */
describe('market-intelligence publishable event topics', () => {
  it('keeps the published topics owned by the intelligence capability', () => {
    expect('eventTopics' in cryptoProductManifest).toBe(false)
    expect(Object.values(INTELLIGENCE_EVENT_TOPICS)).toEqual([
      'market-intelligence.item.created',
      'market-intelligence.cluster.updated',
      'market-intelligence.impact.created',
      'market-intelligence.sentiment.updated',
      'market-intelligence.source.health.changed'
    ])
  })

  it('consumes no event topic: the item-triggered analysis entry was withdrawn', () => {
    // 2026-11-27 用户口径：自动触发只留舆情、盘口定时、日历三类，条目触发（市场状态 /
    // 恐惧贪婪 / 资金面 / 美债利率 / 利率路径）连同它的消费者一起删掉。留着这条断言，
    // 是为了让「把消费者加回去」这件事必须有人改代码、写进台账——消费一个话题却没人记账，
    // 表现就是任务建得成、永远不触发，不报错也不报警。
    expect('eventConsumers' in cryptoProductManifest).toBe(false)
  })
})

/**
 * 启动自检的那张表：**注册了什么，就必须在清单里登记什么**。
 *
 * 2026-11-05 的事故是这条链的反面：期配置的四个方法在代码里注册了，清单里没有，于是
 * `seal()` 拒绝启动（`product-runtime-method-baseline-mismatch`）——而"启动即崩"只有用户会撞到，
 * 我们不许自己起应用，所以这条必须由用例替用户撞。
 */
describe('market-intelligence product IPC baseline', () => {
  it('lists every briefing method the runtime registers', () => {
    const declared = new Set(cryptoProductManifest.serviceRoutes.map((entry) => entry.method))
    for (const method of Object.values(DAILY_BRIEFING_IPC_METHODS)) {
      expect(declared.has(method)).toBe(true)
    }
  })

  it('declares no briefing method the runtime does not register', () => {
    const registered = new Set<string>(Object.values(DAILY_BRIEFING_IPC_METHODS))
    const declared = cryptoProductManifest.serviceRoutes
      .map((entry) => entry.method)
      .filter((method) => method.startsWith('intelligence.dailyBriefing.'))
    // 两张表要么一样多，要么一定有一边多出来——多出来的那个方向就是"清单里挂着一个没人注册的名字"。
    expect(declared.filter((method) => !registered.has(method))).toEqual([])
  })

})

/**
 * 真机上出过一次：`registerIntelligenceIpc.ts` 只 import 了 `registerCellEnabledIpc` 却**没有调用它**，
 * 渲染层拿到的是 `Unknown product IPC method "…readCellEnabled"`——桥的两端都对、装配处漏了一行。
 * 现在格级启用 IPC 已由 data-sources 的统一 configure 自注册；这条钉住「由能力注册、产品壳不再重复注册」。
 */
describe('the cell-enabled methods are registered by data-sources, not the product registrar', () => {
  it('registers via registerCellEnabledIpc from dataSourcesRuntime and removes the product copy', () => {
    const capability = readFileSync(resolve(process.cwd(), 'capabilities/data-sources/application/dataSourcesRuntime.ts'), 'utf8')
    expect(capability).toContain('registerCellEnabledIpc(')
    const manifest = readFileSync(resolve(process.cwd(), 'capabilities/data-sources/capability.manifest.ts'), 'utf8')
    expect(manifest).toContain('CELL_ENABLED_IPC_METHOD_KEYS')
    const productIpcDir = resolve(process.cwd(), 'products/crypto/ipc')
    const productIpcSources = existsSync(productIpcDir)
      ? readdirSync(productIpcDir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      : []
    for (const name of productIpcSources) {
      expect(readFileSync(resolve(productIpcDir, name), 'utf8'), name).not.toContain('registerCellEnabledIpc(')
    }
  })
})

/**
 * 发帖记录只读方法必须出现在产品的 serviceRoutes 清单里：
 * 漏登记时 seal 会拒绝启动（启动即崩），只有用户会撞到，所以由产品侧用例替用户撞。
 * 用例原在根 `postRunSourceRoute.test.ts`，并入产品壳守卫文件；路由本身归 we-media 能力。
 */
describe('market-intelligence post run source IPC route', () => {
  it('declares the post run source read method in serviceRoutes', () => {
    const declared = cryptoProductManifest.serviceRoutes.map((entry) => entry.method)
    expect(declared).toContain(POST_RUN_SOURCE_IPC_METHODS.postRunSource)
  })
})

/**
 * 发帖两列只读方法必须出现在产品的 serviceRoutes 清单里：
 * 漏登记时 seal 会拒绝启动，真机打开只会显示「这次没读到发帖记录」。
 */
describe('market-intelligence post board list IPC route', () => {
  it('declares the post board list read method in serviceRoutes', () => {
    const declared = cryptoProductManifest.serviceRoutes.map((entry) => entry.method)
    expect(declared).toContain(POST_BOARD_IPC_METHODS.postBoardList)
  })
})

/**
 * 候选池只读两件必须出现在产品的 serviceRoutes 清单里：
 * 漏登记时 seal 会拒绝启动，候选池真机读不到真实候选。
 */
describe('market-intelligence candidate pool IPC routes', () => {
  it('declares the candidate board and detail read methods in serviceRoutes', () => {
    const declared = cryptoProductManifest.serviceRoutes.map((entry) => entry.method)
    expect(declared).toContain(CANDIDATE_IPC_METHODS.candidateBoard)
    expect(declared).toContain(CANDIDATE_IPC_METHODS.candidateDetail)
  })
})
