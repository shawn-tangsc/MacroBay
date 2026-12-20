import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { ProductAgentToolRegistration, ProductManifest } from '../product-manifest'
import type { ProductNotificationCatalog } from '../notifications/contracts/productNotificationCatalog'
import type { GeneratedProductRegistry } from './types'
import { renderProductAgentToolCatalogsFile, renderProductManifestsFile, renderProductNotificationCatalogsFile, renderProductNotificationCopyFile, renderProductServiceRoutesFile, renderShellRegistryFile } from './renderArtifacts'
import { toProductPanelRegistration } from '../workspace/registry/panelRegistry'
import { resolveMenuPageWorkspaceCapability } from '../workspace/registry/workspacePageRegistry'
import { agentApprovalFieldLabels } from '../ai/product-tools/i18n/agentApprovalFields'
import {
  assertNotificationEvents,
  assertNotificationProducerClaims,
  assertNotificationProducerPlatformDelivers
} from './notificationManifest'
import {
  normalizeShellContributions,
  ProductRegistryValidationError,
  toAgentToolCatalogExportName,
  toGlobalContributionId,
  toManifestExportName,
  toNotificationCatalogExportName,
  toProductRoutePath,
  validateDiscoveredProductManifest
} from './validate'

export interface GenerateProductRegistryOptions {
  workspaceRoot: string
  outputDir?: string
}

export interface DiscoveredProduct {
  productId: string
  productDir: string
  manifestPath: string
  exportName: string
  manifest: ProductManifest
  notificationCatalog?: ProductNotificationCatalog
  agentToolRegistrations?: readonly ProductAgentToolRegistration[]
}

function assertNotificationCatalog(product: DiscoveredProduct): void {
  const catalog = product.notificationCatalog
  if (catalog === undefined) return
  const source = {
    notificationEvents: catalog.events,
    notificationApproval: catalog.approval,
    notificationProducerClaims: catalog.producerClaims,
    notificationProducerPlatformDelivers: catalog.producerPlatformDelivers
  } as unknown as ProductManifest
  assertNotificationEvents(source, product.productId)
  assertNotificationProducerClaims(source, product.productId)
  assertNotificationProducerPlatformDelivers(source, product.productId)
}

export async function discoverProductManifests(workspaceRoot: string): Promise<DiscoveredProduct[]> {
  const productsRoot = resolve(workspaceRoot, 'products')
  if (!existsSync(productsRoot)) return []

  const entries = readdirSync(productsRoot, { withFileTypes: true })
  const discovered: DiscoveredProduct[] = []

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name === 'generated') continue

    const productId = entry.name
    const productDir = resolve(productsRoot, productId)
    const manifestPath = resolve(productDir, 'product.manifest.ts')
    if (!existsSync(manifestPath)) continue

    const exportName = toManifestExportName(productId)
    const manifestModule = (await import(pathToFileURL(manifestPath).href)) as Record<string, ProductManifest>
    const manifest = manifestModule[exportName]
    if (!manifest) {
      throw new ProductRegistryValidationError(
        `Missing manifest export "${exportName}" in products/${productId}/product.manifest.ts`
      )
    }

    discovered.push({
      productId,
      productDir,
      manifestPath,
      exportName,
      manifest
    })
  }

  return discovered.sort((left, right) => left.productId.localeCompare(right.productId))
}

/**
 * 通知目录可能把各能力 manifest 与文案一起拉进来（比 manifest 本身重得多），
 * 只在真正生成注册表时加载，避免发现 manifest 的调用方多背一次模块初始化。
 */
export async function withProductGeneratedCatalogs(
  products: readonly DiscoveredProduct[]
): Promise<DiscoveredProduct[]> {
  const attached: DiscoveredProduct[] = []
  for (const product of products) {
    const notificationCatalogPath = resolve(product.productDir, 'productNotifications.ts')
    let notificationCatalog: ProductNotificationCatalog | undefined
    if (existsSync(notificationCatalogPath)) {
      const notificationExportName = toNotificationCatalogExportName(product.productId)
      const notificationModule = (await import(pathToFileURL(notificationCatalogPath).href)) as Record<string, ProductNotificationCatalog | undefined>
      notificationCatalog = notificationModule[notificationExportName]
      if (notificationCatalog === undefined) {
        throw new ProductRegistryValidationError(
          `Missing notification catalog export "${notificationExportName}" in products/${product.productId}/productNotifications.ts`
        )
      }
      if (notificationCatalog.productId !== product.productId) {
        throw new ProductRegistryValidationError(
          `Notification catalog in products/${product.productId}/productNotifications.ts declares productId "${notificationCatalog.productId}"`
        )
      }
    }

    const agentToolsPath = resolve(product.productDir, 'productAgentTools.ts')
    let agentToolRegistrations: readonly ProductAgentToolRegistration[] | undefined
    if (existsSync(agentToolsPath)) {
      const agentToolsExportName = toAgentToolCatalogExportName(product.productId)
      const agentToolsModule = (await import(pathToFileURL(agentToolsPath).href)) as Record<string, readonly ProductAgentToolRegistration[] | undefined>
      agentToolRegistrations = agentToolsModule[agentToolsExportName]
      if (agentToolRegistrations === undefined) {
        throw new ProductRegistryValidationError(
          `Missing agent tool export "${agentToolsExportName}" in products/${product.productId}/productAgentTools.ts`
        )
      }
    }
    attached.push({
      ...product,
      ...(notificationCatalog === undefined ? {} : { notificationCatalog }),
      ...(agentToolRegistrations === undefined ? {} : { agentToolRegistrations })
    })
  }
  return attached
}

export function buildGeneratedProductRegistry(products: readonly DiscoveredProduct[]): GeneratedProductRegistry {
  const globalMenuIds = new Set<string>()
  const globalSettingsIds = new Set<string>()
  const routePaths = new Set<string>()

  for (const product of products) {
    validateDiscoveredProductManifest(
      product.productId,
      product.productDir,
      product.manifest,
      globalMenuIds,
      globalSettingsIds,
      routePaths
    )
    if (product.notificationCatalog !== undefined) {
      assertNotificationCatalog(product)
    }
  }
  assertUniqueServiceRouteMethods(products)
  assertCrossProductEventTopics(products)

  const menuEntries = products.flatMap((product) => {
    const shellContributions = normalizeShellContributions(product.manifest)
    return shellContributions.menuPages.map((contribution) => ({
      id: toGlobalContributionId(product.productId, contribution.id),
      productId: product.productId,
      productName: product.manifest.name,
      title: contribution.title,
      icon: contribution.icon,
      order: contribution.order,
      routePath: toProductRoutePath(product.productId, contribution.id),
      // P2-01：能力默认值只来自平台命名策略（旧贡献缺字段时的唯一补齐点）
      workspace: resolveMenuPageWorkspaceCapability(contribution),
      // 默认首页：**只有声明过才带上**，未声明时不生成这个键（不是 `home: false`）——
      // 「没有页声明首页」与「另一页声明了首页」是两个不同的问题，见 `GeneratedProductMenuEntry.home`。
      ...(contribution.home === true ? { home: true as const } : {}),
      modulePath: contribution.module
    }))
  })

  assertUniqueSettingsNavIntent(products)

  // 首页页头动作（§9.12）：至多一个产品声明；两个产品各交一套就是「谁赢」的随机结果。
  const homeHeaderActionDeclarations = products.flatMap((product) => {
    const declared = normalizeShellContributions(product.manifest).homeHeaderActions
    return declared === undefined ? [] : [{ productId: product.productId }]
  })
  if (homeHeaderActionDeclarations.length > 1) {
    throw new ProductRegistryValidationError(
      `home header actions declared by more than one product: ${homeHeaderActionDeclarations.map((entry) => entry.productId).join(', ')}`
    )
  }
  const homeHeaderActions = products.flatMap((product) =>
    (normalizeShellContributions(product.manifest).homeHeaderActions ?? []).map((contribution) => ({
      id: toGlobalContributionId(product.productId, contribution.id),
      productId: product.productId,
      order: contribution.order,
      modulePath: contribution.module,
      ...(contribution.export === undefined ? {} : { exportName: contribution.export })
    }))
  )

  const windowEntries = products.flatMap((product) => {
    const shellContributions = normalizeShellContributions(product.manifest)
    return (shellContributions.windowEntries ?? []).map((contribution) => ({
      id: toGlobalContributionId(product.productId, contribution.id),
      productId: product.productId,
      modulePath: contribution.module
    }))
  })

  const rendererBootModules = products.flatMap((product) => {
    const shellContributions = normalizeShellContributions(product.manifest)
    return (shellContributions.rendererBootModules ?? []).map((contribution) => ({
      productId: product.productId,
      modulePath: contribution.module
    }))
  })

  const settingsEntries = products.flatMap((product) => {
    const shellContributions = normalizeShellContributions(product.manifest)
    return shellContributions.settingsSections.map((contribution) => ({
      id: toGlobalContributionId(product.productId, contribution.id),
      productId: product.productId,
      productName: product.manifest.name,
      title: contribution.title,
      icon: contribution.icon,
      order: contribution.order,
      // 带路意图：**只有声明过才带上**，未声明时生成物里没有这个键——壳层据此知道这页不带路。
      ...(contribution.navIntent === undefined ? {} : { navIntent: contribution.navIntent }),
      modulePath: contribution.module
    }))
  })

  const approvalFieldLabels = agentApprovalFieldLabels
  const notificationCopy = Object.fromEntries(
    products
      .filter((product) => product.notificationCatalog !== undefined)
      .map((product) => [product.productId, product.notificationCatalog!.copy])
  )

  return {
    productIds: products.map((product) => product.productId),
    homeHeaderActions,
    approvalFieldLabels,
    notificationCopy,
    menuEntries,
    windowEntries,
    settingsEntries,
    panelEntries: products.flatMap((product) => (normalizeShellContributions(product.manifest).panels ?? [])
      .map((panel) => ({
        productId: product.productId,
        registration: toProductPanelRegistration(product.productId, panel),
        modulePath: panel.module
      }))),
    settingsDrawers: products.flatMap((product) => {
      const declared = normalizeShellContributions(product.manifest).settingsDrawer
      if (declared === undefined) return []
      assertValidSettingsDrawer(product, declared)
      return [{ productId: product.productId, productName: product.manifest.name, menus: declared.map((menu) => menu.id) }]
    }),
    rendererBootModules
  }
}

/**
 * 抽屉声明只放菜单 id：空 id、或同一产品里两个同 id 的菜单，都会让「哪一屏」变成数组顺序说了算。
 * 在生成期就报错，而不是让壳层渲染一个打开后不知道去哪的入口。
 */
function assertValidSettingsDrawer(
  product: DiscoveredProduct,
  menus: readonly { id: string }[]
): void {
  const seen = new Set<string>()
  for (const menu of menus) {
    if (menu.id.trim().length === 0) {
      throw new ProductRegistryValidationError(
        `Product "${product.productId}" declares a settings drawer menu with an empty id.`
      )
    }
    if (seen.has(menu.id)) {
      throw new ProductRegistryValidationError(
        `Product "${product.productId}" declares the settings drawer menu "${menu.id}" twice.`
      )
    }
    seen.add(menu.id)
  }
}

/**
 * 一个 service route 方法只能归一个产品：两个产品声明同一个 method 时，
 * `invokeRegisteredMethod` 只能路由到一个产品，另一个永远不可达且取决于发现顺序。
 * 在生成期直接报错，而不是让运行时「取先找到的那个」。
 */
function assertUniqueServiceRouteMethods(products: readonly DiscoveredProduct[]): void {
  const owner = new Map<string, string>()
  for (const product of products) {
    for (const route of product.manifest.serviceRoutes) {
      const method = route.method.trim()
      const existing = owner.get(method)
      if (existing !== undefined) {
        throw new ProductRegistryValidationError(
          `Service route method "${method}" is declared by both "${existing}" and "${product.productId}"; ` +
            'a method has exactly one product route.'
        )
      }
      owner.set(method, product.productId)
    }
  }
}

/**
 * 同一个带路意图只能有一个落点。
 *
 * 壳层按意图找设置页，两页标同一个意图时它只能取先找到的那个——另一个变成**永远到不了的入口**，
 * 而且没人会发现（两页都编得过、都渲染得出来）。所以在这里报错，而不是让数组顺序决定谁赢。
 */
function assertUniqueSettingsNavIntent(products: readonly DiscoveredProduct[]): void {
  const owner = new Map<string, string>()
  for (const product of products) {
    for (const contribution of normalizeShellContributions(product.manifest).settingsSections) {
      const intent = contribution.navIntent
      if (intent === undefined) continue
      const globalId = toGlobalContributionId(product.productId, contribution.id)
      const existing = owner.get(intent)
      if (existing !== undefined) {
        throw new ProductRegistryValidationError(
          `Settings nav intent "${intent}" is declared by both "${existing}" and "${globalId}"; ` +
            'the shell resolves an intent to exactly one panel, so one of them would never be reachable.'
        )
      }
      owner.set(intent, globalId)
    }
  }
}

function renderProductServicesFile(products: readonly DiscoveredProduct[]): string {
  // 约定：存在 service/bootstrap.ts 的产品会自动注册 main 进程 IPC
  const bootstraps = products
    .map((product) => {
      const bootstrapPath = resolve(product.productDir, 'service/bootstrap.ts')
      if (!existsSync(bootstrapPath)) return null
      return {
        productId: product.productId,
        importPath: `../${product.productId}/service/bootstrap`
      }
    })
    .filter((entry): entry is { productId: string; importPath: string } => entry !== null)

  const imports = bootstraps
    .map((entry) => `import { registerServices as register${toManifestExportName(entry.productId)}Services } from '${entry.importPath}'`)
    .join('\n')

  // 每个产品单独包一层：注册失败时把产品 id 挂在错误上，启动失败日志与失败页共用这一条，
  // 不做第二份记录（聚合调用本身看不出是谁失败了）。
  const registrations = bootstraps
    .map(
      (entry) =>
        `  await runProductRegistration('${entry.productId}', () => register${toManifestExportName(entry.productId)}Services(deps))`
    )
    .join('\n')

  return `/* eslint-disable */
// This file is generated by scripts/generate-product-registry.ts. Do not edit by hand.

import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { JobRuntime } from '@platform/jobs'
import type { EventBusRuntime } from '@platform/message-bus'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'
import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import { runProductRegistration } from '@platform/product-registry/productRegistrationFailure'
import type { ProductServiceDisposerRegistrar } from '@platform/product-registry/productServiceDisposerRegistry'
import type { NetworkSettings } from '@platform/settings/schema/appSettings'
import type { SecretVault } from '@platform/secrets/secretVaultTypes'
${imports ? `\n${imports}` : ''}

export type ProductServiceDependencies = {
  register: ProductIpcRegistrar
  jobRuntime: JobRuntime
  eventBusRuntime: EventBusRuntime
  getProviderState: () => Promise<ProviderState>
  getAppLanguage: () => Promise<'zh-CN' | 'en-US'>
  /** The reader's display zone; a product's schedule and day boundary follow the setting. */
  getTimeZone: () => string
  getNetworkSettings: () => Promise<NetworkSettings>
  /**
   * 平台的落盘日志（app.log）。产品要留一条**事后可查**的事实（补跑、后台任务、降级），
   * 就走这条通道——console.log 只落在跑 dev 的那个终端里，事后查不到。
   */
  log: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  platformFetch: typeof fetch
  secretVault: SecretVault
  registerProductAgentToolHandler: (registration: ProductAgentToolHandlerRegistration) => void
  registerProductCache: ProductCacheRegistrar
  registerProductDisposer: ProductServiceDisposerRegistrar
  isWebSearchProviderReady?: () => Promise<boolean>
  /** 只读搜索入口（产品侧缺值时取一次）；宿主透传平台 WebSearchService，产品不自己发请求。 */
  searchWeb?: (request: import('@platform/ai/web-search').WebSearchSearchKeywordsRequest) => Promise<Pick<import('@platform/ai/web-search').WebSearchResponse, 'results'>>
  /** 只读正文抓取：摘要没有值时的第二跳，与 searchWeb 同一条通道（2026-12-14）。 */
  fetchUrls?: (request: import('@platform/ai/web-search').WebSearchFetchUrlsRequest) => Promise<Pick<import('@platform/ai/web-search').WebSearchResponse, 'results'>>
}

export async function registerProductServices(deps: ProductServiceDependencies): Promise<void> {
${registrations || '  // No product services registered.'}
}
`
}

export async function generateProductRegistry(options: GenerateProductRegistryOptions): Promise<GeneratedProductRegistry> {
  const outputDir = options.outputDir ?? resolve(options.workspaceRoot, 'products/generated')
  const products = await withProductGeneratedCatalogs(await discoverProductManifests(options.workspaceRoot))
  const registry = buildGeneratedProductRegistry(products)

  mkdirSync(outputDir, { recursive: true })
  writeFileSync(join(outputDir, 'productManifests.ts'), renderProductManifestsFile(products), 'utf8')
  writeFileSync(join(outputDir, 'productServiceRoutes.ts'), renderProductServiceRoutesFile(products), 'utf8')
  writeFileSync(join(outputDir, 'shellRegistry.ts'), renderShellRegistryFile(products, registry), 'utf8')
  writeFileSync(join(outputDir, 'productNotificationCopy.ts'), renderProductNotificationCopyFile(registry), 'utf8')
  writeFileSync(join(outputDir, 'productNotificationCatalogs.ts'), renderProductNotificationCatalogsFile(products), 'utf8')
  writeFileSync(join(outputDir, 'productAgentToolCatalogs.ts'), renderProductAgentToolCatalogsFile(products), 'utf8')
  writeFileSync(join(outputDir, 'productServices.ts'), renderProductServicesFile(products), 'utf8')

  return registry
}

export function assertGeneratedArtifactsExist(workspaceRoot: string): void {
  const outputDir = resolve(workspaceRoot, 'products/generated')
  for (const fileName of ['productManifests.ts', 'productServiceRoutes.ts', 'shellRegistry.ts', 'productNotificationCatalogs.ts', 'productAgentToolCatalogs.ts', 'productServices.ts']) {
    const filePath = resolve(outputDir, fileName)
    if (!existsSync(filePath)) {
      throw new ProductRegistryValidationError(
        `Missing generated artifact ${filePath}. Run "pnpm generate:products" before dev, build, test, or typecheck.`
      )
    }
  }
}

export async function generateProductRegistryArtifacts(options: GenerateProductRegistryOptions): Promise<GeneratedProductRegistry> {
  return generateProductRegistry(options)
}

/**
 * 跨产品的事件话题守卫（`MI-11-R22` A1，架构师 2026-11-01 要求与目录同批）。
 *
 * 两条，都是「合并之前先解决歧义」：
 * 1. 一个 topic 只能由一个产品声明——两个产品声明同一个 topic，订阅目录就说不清是谁发布的；
 * 2. 消费声明必须落在某产品的发布声明里——消费别家的话题合法，但话题本身必须被某处声明过，
 *    否则订阅校验会把一个合法的消费判成非法。
 */
function assertCrossProductEventTopics(products: readonly DiscoveredProduct[]): void {
  const publisherByTopic = new Map<string, string>()

  for (const product of products) {
    for (const topic of product.manifest.eventTopics ?? []) {
      const existing = publisherByTopic.get(topic)
      if (existing && existing !== product.productId) {
        throw new ProductRegistryValidationError(
          `event topic "${topic}" is declared by both "${existing}" and "${product.productId}"; a topic has exactly one publisher`
        )
      }
      publisherByTopic.set(topic, product.productId)
    }
  }

  for (const product of products) {
    for (const consumer of product.manifest.eventConsumers ?? []) {
      for (const topic of consumer.topics ?? []) {
        if (!publisherByTopic.has(topic)) {
          throw new ProductRegistryValidationError(
            `product "${product.productId}" consumer "${consumer.id}" subscribes to an undeclared event topic: ${topic}`
          )
        }
      }
    }
  }
}
