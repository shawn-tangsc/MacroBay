import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

// `registerIntelligenceIpc` 在模块加载时取 `app.getPath`；守卫只跑注册、不碰磁盘。
vi.mock('electron', () => ({ app: { getPath: () => resolve(process.cwd(), '.tmp-manifest-guard') } }))

import { createProductIpcRegistry } from '@platform/desktop/ipc/productIpcRegistry'

import { DAILY_BRIEFING_IPC_METHODS } from '@capabilities/briefing'
import { MACRO_INDICATOR_IPC_METHODS } from '@capabilities/event-watch'
import { POST_RUN_SOURCE_IPC_METHODS } from '@capabilities/we-media'
import { registerIntelligenceIpc } from './ipc/registerIntelligenceIpc'
import { marketIntelligenceProductManifest } from './product.manifest'
import { marketIntelligenceProductAgentTools } from './productAgentTools'
import { capabilityTools } from '@capabilities/generated/capabilityTools'
import { INTELLIGENCE_EVENT_TOPICS } from '@capabilities/intelligence/browser'

describe('market-intelligence product manifest', () => {
  it('localizes the module display name shown by the shell', () => {
    expect(marketIntelligenceProductManifest.name).toEqual({
      'zh-CN': '情报模块',
      'en-US': 'Market Intelligence'
    })
  })

  it('no longer contributes any platform settings section', () => {
    // 用户 2026-11-11：通用设置里不再显示产品配置；运行日志、通知、情报源三条页面全部撤下，
    // 内容改由产品自己的配置抽屉承载。抽屉的菜单集由 `settingsDrawerDeclaration` 守卫对齐。
    expect(marketIntelligenceProductManifest.shellContributions?.settingsSections).toEqual([])
  })

  it('keeps one blank intelligence page without removing existing intelligence capabilities', () => {
    expect(marketIntelligenceProductManifest.shellContributions?.menuPages).toEqual([
      {
        id: 'intelligence',
        title: { 'zh-CN': '情报', 'en-US': 'Intelligence' },
        icon: 'radar',
        order: 10,
        // 首页已移到壳层内置页（`builtInWorkspacePages`），产品不再声明默认落点（用户 2026-12-15）。
        module: './desktop/pages/intelligence'
      }
    ])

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
    const serviceMethods = marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)

    expect(serviceMethods).toEqual(expect.arrayContaining(preservedMethods))
  })

  it('does not declare a product settings drawer; settings live in capabilities/settings-hub', () => {
    // 用户 2026-12-19：设置抽屉归能力层 capabilities/settings-hub，产品只留打开/挂载入口；
    // 旧产品 7 屏菜单声明已删除，平台设置贡献保持空。
    expect(marketIntelligenceProductManifest.shellContributions?.settingsSections).toEqual([])
    expect(marketIntelligenceProductManifest.shellContributions).not.toHaveProperty('settingsDrawer')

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
    const serviceMethods = marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method)

    expect(serviceMethods).toEqual(expect.arrayContaining(sourceMethods))
  })

  it('declares the macro indicator IPC method exactly once (one fact, one declaration)', () => {
    const declared = marketIntelligenceProductManifest.serviceRoutes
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
    expect(marketIntelligenceProductAgentTools.some(item => item.toolName === 'explain_figure')).toBe(false)
    expect(capabilityTools.some(tool => tool.toolName === 'explain_figure')).toBe(true)
  })

  it('allows only the approved read-only IPC clients in page composition and keeps portal components isolated', () => {
    const page = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/index.tsx'), 'utf8')
    // The page composes these injected read-only clients and nothing else; each is named here so
    // another one cannot slip in without this list changing.
    // 页面现已不再 import 任何 `shared/ipc/*` 路径：格级启用客户端也改从
    // `@capabilities/data-sources/ui` 直接引用（只读 `read` / `readSelection`）。
    // `intelligenceSentimentOptionsCardClient` 只有一个 `query`：入参 `asOf` / `timeZone` /
    // `windowDays`，走 `registerIntelligencePublicQueryIpc.ts` 的 `querySentimentOptionsCard`，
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
    expect('eventTopics' in marketIntelligenceProductManifest).toBe(false)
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
    expect('eventConsumers' in marketIntelligenceProductManifest).toBe(false)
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
    const declared = new Set(marketIntelligenceProductManifest.serviceRoutes.map((entry) => entry.method))
    for (const method of Object.values(DAILY_BRIEFING_IPC_METHODS)) {
      expect(declared.has(method)).toBe(true)
    }
  })

  it('declares no briefing method the runtime does not register', () => {
    const registered = new Set<string>(Object.values(DAILY_BRIEFING_IPC_METHODS))
    const declared = marketIntelligenceProductManifest.serviceRoutes
      .map((entry) => entry.method)
      .filter((method) => method.startsWith('intelligence.dailyBriefing.'))
    // 两张表要么一样多，要么一定有一边多出来——多出来的那个方向就是"清单里挂着一个没人注册的名字"。
    expect(declared.filter((method) => !registered.has(method))).toEqual([])
  })

  /**
   * 2026-11-06 22:55 的事故（`3224c49`）：`registerIntelligenceIpc` 里新注册了两个通道，
   * 清单没同步，`seal()` 拒绝启动——用户看到 `product-runtime-method-baseline-mismatch`。
   * 上面的用例只核对清单自己的常量，抓不到"注册了但没登记"；这条跑**真实注册**再对清单。
   */
  it('declares every method registerIntelligenceIpc actually registers', () => {
    const registry = createProductIpcRegistry()
    registerIntelligenceIpc(registry.register, {} as never, {} as never)

    const registered = registry.seal().map(({ method }) => method)
    const declared = new Set<string>(marketIntelligenceProductManifest.serviceRoutes.map(({ method }) => method))
    expect(registered.filter((method) => !declared.has(method))).toEqual([])
  })
})

/**
 * 源码守卫：这一族的字符串**只许在契约文件里出现一次**。
 *
 * 常量 + manifest spread 仍然能被绕过——下一个人写
 * `register(PRODUCT_ID, 'intelligence.newThing', …)`，清单照样没有它，运行时比对也就
 * 只在应用启动那一刻才红；这条让「注册了没登记」在写的当时就红。反向用例证明它真会红。
 */
describe('market-intelligence IPC method literals', () => {
  const registrarPath = resolve(
    process.cwd(),
    'products/market-intelligence/ipc/registerIntelligenceIpc.ts'
  )

  function handWrittenMethodNames(source: string): string[] {
    return [...source.matchAll(/['"](intelligence\.[^'"]+)['"]/g)].map((match) => match[1]!)
  }

  it('keeps every method name in the contract table, not in the registrar', () => {
    const source = readFileSync(registrarPath, 'utf8')
    // 先证明读到的是那个真文件：它必须已经在用常量表，空文件或改名都过不了这一关。
    expect(source).toContain('INTELLIGENCE_IPC_METHODS.getTimeline')
    expect(handWrittenMethodNames(source)).toEqual([])
  })

  it('flags a handwritten name put back into the registrar (reverse case)', () => {
    const source = readFileSync(registrarPath, 'utf8')
    const withLiteral = `${source}\nregister(PRODUCT_ID, 'intelligence.rogueChannel', async () => undefined)\n`
    expect(handWrittenMethodNames(withLiteral)).toEqual(['intelligence.rogueChannel'])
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
    const product = readFileSync(resolve(process.cwd(), 'products/market-intelligence/ipc/registerIntelligenceIpc.ts'), 'utf8')
    expect(product).not.toContain('registerCellEnabledIpc(')
  })
})

/**
 * 发帖记录只读方法必须出现在产品的 serviceRoutes 清单里：
 * 漏登记时 seal 会拒绝启动（启动即崩），只有用户会撞到，所以由产品侧用例替用户撞。
 * 用例原在根 `postRunSourceRoute.test.ts`，并入产品壳守卫文件；路由本身归 we-media 能力。
 */
describe('market-intelligence post run source IPC route', () => {
  it('declares the post run source read method in serviceRoutes', () => {
    const declared = marketIntelligenceProductManifest.serviceRoutes.map((entry) => entry.method)
    expect(declared).toContain(POST_RUN_SOURCE_IPC_METHODS.postRunSource)
  })
})
