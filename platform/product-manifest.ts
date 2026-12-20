import type { WorkspacePanelRegistration } from './workspace/contracts'
import type { NotificationEventDeclaration } from './notifications/contracts/notificationEventCatalog'
import type { NotificationEventPolicyEntry } from './notifications/contracts/notificationEventCatalog'
import type { NotificationCopyTableSet } from './notifications/contracts/notificationCopyPort'

export interface LocalizedText {
  'zh-CN': string
  'en-US': string
}

/**
 * 产品**声明**的工具审批字段文案：`工具名 → 字段名 → 两种语言的一句话`。
 *
 * 为什么不在壳层写：那些字段名是产品的业务概念，平台删掉产品包之后不该还留着它们的名字与文案。
 * 壳层只提供「把请求参数画成字段行」的能力，词由产品给——取不到就不画字段行，退回原来的
 * JSON 摘要，而不是编一个名字。
 */
export type ProductApprovalFieldLabelTable = Readonly<
  Record<string, Readonly<Record<string, LocalizedText>>>
>

/**
 * P2-01 additive：一级菜单页的 workspace 能力声明。**可选**——缺省时由
 * `WorkspacePageRegistrationPolicy` 补齐平台默认值（可分离 + 单实例），因此旧 manifest 无需改动。
 */
export interface ProductMenuPageWorkspaceCapability {
  supportsDetached?: boolean
  allowMultipleInstances?: boolean
}

export interface ProductMenuPageContribution {
  id: string
  title: LocalizedText
  icon: string
  order: number
  module: string
  workspace?: ProductMenuPageWorkspaceCapability
  /**
   * 声明「这一页是默认首页」。
   *
   * **标在菜单项上，不是写一个 `defaultHomePageId: 'x'` 字符串**：字符串形状让「指向一个不在菜单里的
   * 页」成为可达状态，于是就得为它写回落、诊断和用例；标在项上，那个状态在结构上不存在——项不在了，
   * 它的 `home` 自然也不在。
   *
   * 只有首次启动、或布局被重置（没有任何可恢复的活动页）时才会被用到；「接着上次看」优先。
   */
  home?: true
}

/**
 * 设置分区能被壳层按**业务意图**找见的名字（闭集），而不是让壳层记住某个产品的面板 id。
 *
 * 壳层有一类入口不属于平台：「配置任务要用的数据源在哪一页」只有产品说得清，可壳层不许认识任何
 * 具体产品——认识了，删掉那个产品包之后壳里还留着一个指向不存在页面的按钮。所以产品在自己的设置
 * 分区上标一个意图，壳层按意图找：**找到就带路，找不到就不出这个入口**（与
 * `ProductApprovalFieldLabelTable` 同一条规矩）。
 *
 * 新增一个意图之前先问：壳层真的有一个「带路」场景吗？不是给每个分区都标一遍。
 * `resource-sources` = 产品里那页「任务/自动工作用到的数据源在哪配、怎么启用」。
 */
export type ProductSettingsNavIntent = 'resource-sources'

export interface ProductSettingsSectionContribution {
  id: string
  title: LocalizedText
  icon: string
  order: number
  module: string
  /** 见 `ProductSettingsNavIntent`：壳层按它找这一页，而不是按面板 id。 */
  navIntent?: ProductSettingsNavIntent
}

/**
 * 产品自己的设置抽屉**声明**（架构师 2026-11-11 签）：只放菜单 id，不放标题。
 *
 * 壳层不渲染菜单名（那颗按钮是平台自己的「去设置」），所以这里不逼平台解析产品文案；
 * 将来真要显示落点名，用 `title: LocalizedText` 数据，与 `settingsSections.title` 同形。
 * 平台敢渲染入口的前提是产品真能兑现：声明集必须与抽屉实际菜单集一致（产品侧守卫）。
 */
export interface ProductSettingsDrawerContribution {
  id: string
}

/**
 * 产品提供的**一次性窗口入口**（2026-11-22，自动推送带图那批）。
 *
 * 用途：主进程要在一个不显示的窗口里把某个产品页面渲染成图片（简报海报就是第一个），
 * 这个页面不进展台菜单、也不能让壳层硬编码产品路径——所以由产品声明一个模块，生成器出
 * 一个 loader，壳层按启动参数加载它。
 *
 * `id` 是产品内标识；`module` 是受生成器校验的产品内相对入口，必须存在。
 */
export interface ProductWindowEntryContribution {
  id: string
  module: string
}

/**
 * 渲染层启动模块（架构师 2026-12-18 §11.1.2 ⑧）：壳在渲染进程启动时 `import()` 求值的模块。
 *
 * 用途：产品页面尚未被打开过的**首次启动**里，页面模块里的渲染层副作用（典型是头像 URL 注册）
 * 还没有执行；首页是壳内置页，不会加载产品页。把这类模块声明在这里，由壳启动时求值一次。
 *
 * `module` 是受生成器校验的产品内相对入口，必须存在；失败只记日志，不阻塞首帧。
 */
export interface ProductRendererBootModuleContribution {
  module: string
}

/**
 * 首页页头动作组件（架构师 2026-12-18 §9.12）：产品交一颗自己接线的页头动作组件。
 *
 * `id` 产品内唯一（生成物加 productId 前缀）；`module` 是产品内相对入口（生成期校验存在），
 * `export` 缺省用默认导出（生成期校验该导出真实存在）；`order` 决定同一声明里的顺序。
 * 壳只给位置，不给组件任何业务 props。
 */
export interface ProductHomeHeaderActionContribution {
  id: string
  module: string
  export?: string
  order: number
}

export interface ProductShellContributions {
  menuPages: readonly ProductMenuPageContribution[]
  /** 见 `ProductWindowEntryContribution`：不进菜单、只在主进程起一次性窗口时加载。 */
  windowEntries?: readonly ProductWindowEntryContribution[]
  /** 见 `ProductRendererBootModuleContribution`：壳启动时求值，不阻塞首帧、失败只记日志。 */
  rendererBootModules?: readonly ProductRendererBootModuleContribution[]
  /** 见 `ProductHomeHeaderActionContribution`：首页页头动作，至多一个产品声明。 */
  homeHeaderActions?: readonly ProductHomeHeaderActionContribution[]
  settingsSections: readonly ProductSettingsSectionContribution[]
  panels?: readonly ProductWorkspacePanelContribution[]
  /** 声明「本产品有设置抽屉，它有哪些屏」；未声明 = 壳层不出任何指向它的入口。 */
  settingsDrawer?: readonly ProductSettingsDrawerContribution[]
}

/** id/pageIds 是产品内标识；module 是受生成器校验的产品内相对入口。 */
export interface ProductWorkspacePanelContribution extends Omit<WorkspacePanelRegistration, 'panelId'> {
  id: string
}

export interface ProductRoute {
  id: string
  path: string
  title: string
}

export interface ProductNavigationItem {
  id: string
  title: string
  routeId: string
  icon?: string
}

export interface ProductAgentRegistration {
  id: string
  title: string
  description?: string
  /**
   * 这个产品把哪个 agent 当作**默认**（例如频道消息默认交给它作答）。
   *
   * 一个产品的清单里**最多一个**为真——两个就是两份默认，读的人只能猜；`resolveDefaultAgentId`
   * 与装配期校验都会因此判不出（返回 `undefined`，不是挑第一个）。
   */
  isDefault?: boolean
  skillIds?: readonly string[]
  toolIds?: readonly string[]
  workflowIds?: readonly string[]
}

export interface ProductSkillRegistration {
  id: string
  title: string
  description?: string
  module?: string
}

export interface ProductToolRegistration {
  id: string
  title: string
  description?: string
  module?: string
  scopes?: readonly string[]
}

export const productAgentToolApprovalModes = ['never', 'on-sensitive', 'always'] as const
export type ProductAgentToolApprovalMode = (typeof productAgentToolApprovalModes)[number]

export type ProductAgentToolRegistration = {
  toolName: string
  productId: string
  handlerId: string
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
  schemaVersion: number
  description: string
  /**
   * 工具的本地化短名，给配置界面和运行记录用；省略时界面回退到 `toolName`。
   * `description` 是写给模型的长指令，不能直接当标题。
   */
  title?: LocalizedText
  /** Read-only tools may run without a prompt under `allow-read-only`; mutating tools always ask. */
  readOnly: boolean
  requiresTemporalBoundary: boolean
  timeoutMs?: number
  maxOutputBytes?: number
  requiresApproval: ProductAgentToolApprovalMode
}

export interface ProductWorkflowRegistration {
  id: string
  title: string
  description?: string
  module?: string
  agentIds?: readonly string[]
}

export interface ProductEventConsumerRegistration {
  id: string
  topics: readonly string[]
  handlerId: string
}

export interface ProductServiceRoute {
  method: string
}

export interface ProductManifest {
  id: string
  /** 产品显示名。用户可见处一律按当前语言取名，不得直接把某一语言的字符串写进 UI。 */
  name: LocalizedText
  version: string
  description?: string
  shellContributions?: ProductShellContributions
  routes?: readonly ProductRoute[]
  navigation?: readonly ProductNavigationItem[]
  settingsSections?: readonly unknown[]
  serviceRoutes: readonly ProductServiceRoute[]
  tools: readonly ProductToolRegistration[]
  skills?: readonly ProductSkillRegistration[]
  /**
   * 产品级（非能力包）智能体。
   *
   * 能力包里的智能体只住能力注册表（`capabilityRegistry`），不在这里存副本；产品有哪些智能体
   * 由 `capabilities` + 这里的条目经 `productKnownAgents` 合成一份统一名册（C3b 口径，设计 §11.2.4）。
   */
  agents: readonly ProductAgentRegistration[]
  /**
   * 本产品启用了哪些能力包（能力 id 列表）。
   *
   * 只决定「启用哪些」，不放实现；缺省（C3b-1 迁移期）＝尚未声明，统一名册只取 `agents`。
   * C3b-2 起产品全列启用的能力 id。
   */
  capabilities?: readonly string[]
  workflows?: readonly ProductWorkflowRegistration[]
  policies?: readonly unknown[]
  evaluations?: readonly unknown[]
  jobHandlers?: readonly unknown[]
  /**
   * 该产品**发布**的话题（`MI-11-R22` A1）。定时任务的事件订阅只允许选这里声明过的 topic，
   * 校验目录由生成物 `products/generated/productManifests.ts` 汇总而来。
   *
   * 与下面的 `eventConsumers`（该产品**消费**的话题）方向相反：两字段不是同义词，谁也不许从谁推导。
   * 没声明的话题不可订阅——发布方新增话题必须同批声明，否则任务建得成、永远不触发。
   */
  eventTopics?: readonly string[]
  eventConsumers?: readonly ProductEventConsumerRegistration[]
  /**
   * 该产品**声明**的通知事件（契约 §3）。目录由平台汇总注入，平台不 import 产品代码。
   *
   * 生效的批准值来自下面同侧的 `notificationApproval`（契约 §7.1b），**不在这里**：
   * 声明写「申请」，批准写「批准」，装配时 `requested ⊆ approved` 才有意义。
   * 形状错误在生成期报（`validate.ts`），不等到读者勾了订阅才发现永远不响。
   */
  notificationEvents?: readonly NotificationEventDeclaration[]
  /**
   * 该产品**声明**的批准值（契约 §7.1b，2026-11-08）：`{ '<eventTypeId>': 批准行 }`，**值由产品自己签**。
   *
   * 平台与产品各带自己那份，装配时合成一份批准视图（`mergeApprovalView`）；同一 id 出现在
   * 两个来源即为装配错误。声明里的 id 必须出现在本产品的 `notificationEvents` 里（装配时校验）。
   */
  notificationApproval?: Readonly<Record<string, NotificationEventPolicyEntry>>
  /**
   * 该产品**声明**的通知文案表（契约 §3.3）：`{ 'zh-CN': {...}, 'en-US': {...} }`。
   *
   * 平台不 import 产品文案文件，装配从注入的 manifest 列表里收这张表；没声明的产品，
   * 它的事件文案解析不到，走平台兜底句并记一次 `copy-unresolved` 诊断。
   */
  notificationCopy?: NotificationCopyTableSet
  /**
   * 该产品**声明**的 producerId（契约 §14.1）：产品自己发的事件所用的稳定任务/来源标识。
   * 声明之后平台不再为同一个 producerId 兜底发；没声明的默认平台发，并记一次
   * `unclaimed-producer` 诊断。格式在生成期校验（前缀、非空、去重），存在性只能运行期观察。
   */
  notificationProducerClaims?: readonly string[]
  /**
   * 该产品**声明归属、但不让渡投递**的 producerId（契约 §14.1，2026-12-08）。
   *
   * 与 `notificationProducerClaims` 的区别只有一个：认领会让渡——产品的 `platform.*` 事件
   * 从此不由平台发；而这一档**只登记归属，投递仍由平台做**。
   *
   * 为什么需要它：`runMarketAnalysis` 这类处理器既发自己产品的事件、又发 `platform.analysis.*`
   * 失败通知。用 claim 登记它，等于把五类真实失败通知一起吞掉；不登记，日志里永远是一条
   * `unclaimed-producer`。两难的正确解是第三档，而不是二选一。
   */
  notificationProducerPlatformDelivers?: readonly string[]
  productAgentTools?: readonly ProductAgentToolRegistration[]
  /**
   * 该产品**声明**的工具审批字段文案（契约见 `ProductApprovalFieldLabelTable`）。
   *
   * 生成物 `products/generated/shellRegistry.ts` 把它汇总成一张表交给壳层；同一个工具名
   * 只能由一个产品声明（生成期校验），否则同一个字段会有两种叫法。
   */
  agentApprovalFieldLabels?: ProductApprovalFieldLabelTable
  migrations?: readonly unknown[]
}

export interface ProductSummary {
  id: string
  /** 产品显示名；渲染层按当前语言解析，不在主进程提前压成单一语言。 */
  name: LocalizedText
  version: string
  description?: string
  routeCount: number
  toolCount: number
  skillCount: number
  agentCount: number
  workflowCount: number
}

/** 能力注册表条目里统一名册需要的部分（与生成的 `capabilityRegistry` 结构兼容，测试可注入合成表）。 */
export type ProductCapabilityAgentSource = Readonly<{
  id: string
  declaration: Readonly<{
    entrypoints?: readonly Readonly<{ id?: unknown; tool?: unknown }>[]
    internalTools?: readonly Readonly<{ id?: unknown; tool?: unknown }>[]
    agents: readonly Readonly<{
      id: string
      title?: LocalizedText
      /** 完整显示名（能力包角色行的 title）；有它就优先，逐字沿用，不再拼「名 · 岗」。 */
      displayTitle?: string
      roleTitle?: LocalizedText
      description?: string
    }>[]
  }>
}>

/** 统一名册里的一条：产品级智能体与能力包智能体在这里是同一个形状。 */
export type ProductKnownAgent = Readonly<{
  id: string
  title: string
  description?: string
  isDefault?: boolean
}>

/**
 * 全仓的默认 agent：清单里**恰好一个** `isDefault` 时才返回它。
 *
 * 为什么只认「恰好一个」：没有就是没有（调用方必须自己决定怎么报错），两个就是配置写错了——
 * 这两种都不许悄悄挑一个，否则「默认」在哪就取决于遍历顺序。
 */
export function resolveDefaultAgentId(manifests: readonly ProductManifest[]): string | undefined {
  const marked = manifests.flatMap((manifest) => manifest.agents.filter((agent) => agent.isDefault === true).map((agent) => agent.id))
  return marked.length === 1 ? marked[0] : undefined
}

/**
 * 统一名册（设计 §11.2.4 的唯一 helper）：`manifest.agents`（产品级）∪ 能力注册表里
 * `capabilityId ∈ manifest.capabilities` 的 agents，按 id 去重。
 *
 * 迁移期旧 manifest 里还留着能力包那 22 行时，去重后不出重复；C3b-2 删掉副本后由注册表补齐。
 * 能力包 agent 的显示名取声明里的中文名（有岗位名时用「名 · 岗」），与产品级注册的字符串标题同一形状。
 */
export function productKnownAgents(
  manifest: ProductManifest,
  capabilityRegistry: readonly ProductCapabilityAgentSource[] = []
): ProductKnownAgent[] {
  const known: ProductKnownAgent[] = []
  const seen = new Set<string>()
  const add = (agent: ProductKnownAgent): void => {
    if (seen.has(agent.id)) return
    seen.add(agent.id)
    known.push(agent)
  }
  for (const agent of manifest.agents) {
    add({
      id: agent.id,
      title: agent.title,
      ...(agent.description === undefined ? {} : { description: agent.description }),
      ...(agent.isDefault === undefined ? {} : { isDefault: agent.isDefault })
    })
  }
  const enabled = new Set(manifest.capabilities ?? [])
  for (const entry of capabilityRegistry) {
    if (!enabled.has(entry.id)) continue
    for (const agent of entry.declaration.agents) {
      const name = agent.title?.['zh-CN'] ?? agent.id
      const roleTitle = agent.roleTitle?.['zh-CN']
      add({
        id: agent.id,
        title: agent.displayTitle ?? (roleTitle === undefined || roleTitle === '' ? name : `${name} · ${roleTitle}`),
        ...(agent.description === undefined ? {} : { description: agent.description })
      })
    }
  }
  return known
}

export function summarizeProductManifests(
  manifests: readonly ProductManifest[],
  capabilityRegistry: readonly ProductCapabilityAgentSource[] = []
): ProductSummary[] {
  return manifests.map((manifest) => {
    const enabled = new Set(manifest.capabilities ?? [])
    let capabilityToolCount = 0
    for (const entry of capabilityRegistry) {
      if (!enabled.has(entry.id)) continue
      for (const item of [...(entry.declaration.entrypoints ?? []), ...(entry.declaration.internalTools ?? [])]) {
        if (item.tool !== undefined) capabilityToolCount += 1
      }
    }
    return {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      routeCount: manifest.routes?.length ?? 0,
      toolCount: manifest.tools.length + capabilityToolCount,
      skillCount: manifest.skills?.length ?? 0,
      agentCount: productKnownAgents(manifest, capabilityRegistry).length,
      workflowCount: manifest.workflows?.length ?? 0
    }
  })
}
