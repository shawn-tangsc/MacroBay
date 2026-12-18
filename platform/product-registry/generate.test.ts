import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildGeneratedProductRegistry, discoverProductManifests, generateProductRegistry } from './generate'
import { renderProductServiceRoutesFile, renderShellRegistryFile } from './renderArtifacts'
import type { ProductManifest } from '../product-manifest'
import { ProductRegistryValidationError, validateDiscoveredProductManifest } from './validate'

describe('product registry generator', () => {
  it('discovers market-intelligence from the workspace manifests', async () => {
    const products = await discoverProductManifests(process.cwd())
    expect(products.map((product) => product.productId)).toContain('market-intelligence')
  })

  it('builds shell registry entries with derived global ids and routes', async () => {
    const products = await discoverProductManifests(process.cwd())
    const registry = buildGeneratedProductRegistry(products)

    const intelligenceEntry = registry.menuEntries.find((entry) => entry.id === 'market-intelligence.intelligence')
    expect(intelligenceEntry).toMatchObject({
      routePath: '/market-intelligence/intelligence',
      icon: 'radar'
    })

    // 用户 2026-11-11：产品配置全部由产品自己的抽屉承载，平台设置侧一条贡献都不再注册。
    const intelligenceSettingsIds = registry.settingsEntries
      .filter((entry) => entry.id.startsWith('market-intelligence.'))
      .map((entry) => entry.id)
    expect(intelligenceSettingsIds).toEqual([])

    // 抽屉只声明菜单 id；壳层据此出「去设置」，产品页据此开抽屉。
    const drawer = registry.settingsDrawers.find((entry) => entry.productId === 'market-intelligence')
    expect(drawer?.menus).toEqual(['sources', 'sourcesData', 'processing', 'analysis', 'briefing', 'notifications', 'runLog'])
  })

  it('rejects manifest ids that do not match the product directory', () => {
    const manifest = {
      id: 'wrong-id',
      name: { 'zh-CN': 'Broken Product', 'en-US': 'Broken Product' },
      version: '0.0.1',
      shellContributions: { menuPages: [], settingsSections: [] },
      routes: [],
      navigation: [],
      settingsSections: [],
      serviceRoutes: [],
      tools: [],
      skills: [],
      agents: [],
      workflows: [],
      policies: [],
      evaluations: [],
      jobHandlers: [],
      migrations: []
    } as unknown as ProductManifest

    expect(() =>
      validateDiscoveredProductManifest('market-intelligence', resolve(process.cwd(), 'products/market-intelligence'), manifest, new Set(), new Set(), new Set())
    ).toThrow(ProductRegistryValidationError)
  })

  it('rejects a product display name that is not localized', () => {
    const manifest = {
      id: 'market-intelligence',
      name: 'Market Intelligence',
      version: '0.0.1',
      shellContributions: { menuPages: [], settingsSections: [] },
      routes: [],
      navigation: [],
      settingsSections: [],
      serviceRoutes: [],
      tools: [],
      skills: [],
      agents: [],
      workflows: [],
      policies: [],
      evaluations: [],
      jobHandlers: [],
      migrations: []
    } as unknown as ProductManifest

    expect(() =>
      validateDiscoveredProductManifest('market-intelligence', resolve(process.cwd(), 'products/market-intelligence'), manifest, new Set(), new Set(), new Set())
    ).toThrow(/must include both zh-CN and en-US text/)
  })

  it('rejects missing contribution module paths', () => {
    const manifest = {
      id: 'market-intelligence',
      name: { 'zh-CN': 'Sample Product', 'en-US': 'Sample Product' },
      version: '0.1.0',
      shellContributions: {
        menuPages: [
          {
            id: 'missing-page',
            title: { 'zh-CN': '缺失', 'en-US': 'Missing' },
            icon: 'home',
            order: 1,
            module: './desktop/pages/does-not-exist'
          }
        ],
        settingsSections: []
      },
      routes: [],
      navigation: [],
      settingsSections: [],
      serviceRoutes: [],
      tools: [],
      skills: [],
      agents: [],
      workflows: [],
      policies: [],
      evaluations: [],
      jobHandlers: [],
      migrations: []
    } as unknown as ProductManifest

    expect(() =>
      validateDiscoveredProductManifest('market-intelligence', resolve(process.cwd(), 'products/market-intelligence'), manifest, new Set(), new Set(), new Set())
    ).toThrow(ProductRegistryValidationError)
  })

  it('rejects duplicate or blank product service route methods', () => {
    const manifest = {
      id: 'market-intelligence',
      name: { 'zh-CN': 'Sample Product', 'en-US': 'Sample Product' },
      version: '0.1.0',
      shellContributions: { menuPages: [], settingsSections: [] },
      routes: [],
      navigation: [],
      settingsSections: [],
      serviceRoutes: [{ method: 'market.getOverview' }, { method: 'market.getOverview' }, { method: '  ' }],
      tools: [],
      skills: [],
      agents: [],
      workflows: [],
      policies: [],
      evaluations: [],
      jobHandlers: [],
      migrations: []
    } satisfies ProductManifest

    expect(() =>
      validateDiscoveredProductManifest(
        'market-intelligence',
        resolve(process.cwd(), 'products/market-intelligence'),
        manifest,
        new Set(),
        new Set(),
        new Set()
      )
    ).toThrow(/service route method/)
  })

  it('generates product service dependencies with platform tool, cache, and channel registration seams', async () => {
    const outputDir = mkdtempSync(join(tmpdir(), 'product-registry-test-'))
    try {
      await generateProductRegistry({
        workspaceRoot: process.cwd(),
        outputDir
      })

      const productServicesSource = readFileSync(join(outputDir, 'productServices.ts'), 'utf8')

      expect(productServicesSource).toContain('registerProductAgentToolHandler')
      expect(productServicesSource).toContain('ProductAgentToolHandlerRegistration')
      expect(productServicesSource).toContain('registerProductCache')
      expect(productServicesSource).toContain('ProductCacheRegistrar')
      expect(productServicesSource).toContain('registerProductDisposer')
      expect(productServicesSource).toContain('ProductServiceDisposerRegistrar')
      expect(productServicesSource).toContain("import type { SecretVault } from '@platform/secrets/secretVaultTypes'")
      expect(productServicesSource).toContain('secretVault: SecretVault')
      expect(productServicesSource).toContain('platformFetch: typeof fetch')
      expect(productServicesSource).toContain('export async function registerProductServices')
      // 每个产品单独包一层：注册失败时产品 id 挂在错误上，启动失败日志与失败页共用这一条。
      expect(productServicesSource).toContain(
        "await runProductRegistration('market-intelligence', () => registermarketIntelligenceProductManifestServices(deps))"
      )
      expect(productServicesSource).toContain(
        "import { runProductRegistration } from '@platform/product-registry/productRegistrationFailure'"
      )
      expect(existsSync(join(outputDir, 'productAgentSeeds.ts'))).toBe(false)
      expect(productServicesSource).not.toContain('function renderProductAgentSeedsFile')
    } finally {
      rmSync(outputDir, { recursive: true, force: true })
    }
  })
})

describe('home content contribution', () => {
  const baseManifest = {
    id: 'sample-product',
    name: { 'zh-CN': '示例产品', 'en-US': 'Sample Product' },
    version: '0.0.1',
    shellContributions: { menuPages: [], settingsSections: [] },
    routes: [],
    navigation: [],
    settingsSections: [],
    serviceRoutes: [],
    tools: [],
    skills: [],
    agents: [],
    workflows: [],
    policies: [],
    evaluations: [],
    jobHandlers: [],
    migrations: []
  } as unknown as ProductManifest

  function discovered(productId: string, homeContent: { module: string } | undefined, productDir?: string) {
    return {
      productId,
      productDir: productDir ?? resolve(process.cwd(), 'products', productId),
      manifestPath: resolve(process.cwd(), 'products', productId, 'product.manifest.ts'),
      exportName: 'sampleProductManifest',
      manifest: {
        ...baseManifest,
        id: productId,
        shellContributions: { menuPages: [], settingsSections: [], ...(homeContent === undefined ? {} : { homeContent }) }
      } as ProductManifest
    }
  }

  it('没有声明时生成物是 null（不是空数组）', () => {
    const registry = buildGeneratedProductRegistry([discovered('market-intelligence', undefined)])
    expect(registry.homeContent).toBeNull()
  })

  it('一个产品声明时生成物只带 productId 与模块路径', () => {
    const registry = buildGeneratedProductRegistry([
      discovered('market-intelligence', { module: './desktop/pages/intelligence' })
    ])
    expect(registry.homeContent).toEqual({
      productId: 'market-intelligence',
      modulePath: './desktop/pages/intelligence'
    })
    // 生成物里不许出现产品词/说明，只有身份与入口。
    expect(Object.keys(registry.homeContent ?? {})).toEqual(['productId', 'modulePath'])
  })

  it('两个产品都声明时生成期直接报错（不是运行时取第一个）', () => {
    const root = mkdtempSync(join(tmpdir(), 'home-content-'))
    try {
      // 两个真实存在的产品目录，各自有一个能解析到的内容模块：校验能过，只剩「至多一处」这条要红。
      for (const id of ['alpha', 'beta']) {
        mkdirSync(join(root, id, 'desktop', 'home'), { recursive: true })
        writeFileSync(join(root, id, 'desktop', 'home', 'homeContent.ts'), 'export const homeContent = {}\n')
      }
      const alphaDir = join(root, 'alpha')
      const betaDir = join(root, 'beta')
      expect(() =>
        buildGeneratedProductRegistry([
          discovered('alpha', { module: './desktop/home/homeContent' }, alphaDir),
          discovered('beta', { module: './desktop/home/homeContent' }, betaDir)
        ])
      ).toThrow(/home content declared by more than one product/u)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('声明的模块不存在时校验期就报错', () => {
    const manifest = discovered('market-intelligence', { module: './desktop/home/doesNotExist' }).manifest
    expect(() =>
      validateDiscoveredProductManifest(
        'market-intelligence',
        resolve(process.cwd(), 'products/market-intelligence'),
        manifest,
        new Set(),
        new Set(),
        new Set()
      )
    ).toThrow(ProductRegistryValidationError)
  })

  it('渲染出的注册表在无声明时是 null，不是 []', () => {
    const registry = buildGeneratedProductRegistry([discovered('market-intelligence', undefined)])
    const source = renderShellRegistryFile([], registry)
    expect(source).toContain('export const productHomeContent: GeneratedProductHomeContentEntry | null = null')
  })
})

describe('renderer boot modules contribution', () => {
  const baseManifest = {
    id: 'sample-product',
    name: { 'zh-CN': '示例产品', 'en-US': 'Sample Product' },
    version: '0.0.1',
    shellContributions: { menuPages: [], settingsSections: [] },
    routes: [],
    navigation: [],
    settingsSections: [],
    serviceRoutes: [],
    tools: [],
    skills: [],
    agents: [],
    workflows: [],
    policies: [],
    evaluations: [],
    jobHandlers: [],
    migrations: []
  } as unknown as ProductManifest

  function discovered(productId: string, productDir: string, modules: readonly { module: string }[]) {
    return {
      productId,
      productDir,
      manifestPath: resolve(productDir, 'product.manifest.ts'),
      exportName: 'sampleProductManifest',
      manifest: {
        ...baseManifest,
        id: productId,
        shellContributions: { menuPages: [], settingsSections: [], rendererBootModules: modules }
      } as ProductManifest
    }
  }

  it('声明的模块生成 productId + 模块路径，并渲染成 productRendererBootModules', () => {
    const root = mkdtempSync(join(tmpdir(), 'boot-modules-'))
    try {
      const productDir = join(root, 'alpha')
      mkdirSync(join(productDir, 'desktop', 'boot'), { recursive: true })
      writeFileSync(join(productDir, 'desktop', 'boot', 'bootModule.ts'), 'export const booted = true\n')
      const registry = buildGeneratedProductRegistry([
        discovered('alpha', productDir, [{ module: './desktop/boot/bootModule' }])
      ])
      expect(registry.rendererBootModules).toEqual([
        { productId: 'alpha', modulePath: './desktop/boot/bootModule' }
      ])
      const source = renderShellRegistryFile([], registry)
      expect(source).toContain('export const productRendererBootModules = [')
      expect(source).toContain('load: () => import("../alpha/desktop/boot/bootModule")')
      expect(source).toContain('] as const satisfies readonly GeneratedProductRendererBootModule[]')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('声明的模块不存在时校验期就报错（不是运行时静默丢头像）', () => {
    const root = mkdtempSync(join(tmpdir(), 'boot-missing-'))
    try {
      const productDir = join(root, 'alpha')
      mkdirSync(productDir, { recursive: true })
      const manifest = discovered('alpha', productDir, [{ module: './desktop/boot/doesNotExist' }]).manifest
      expect(() =>
        validateDiscoveredProductManifest('alpha', productDir, manifest, new Set(), new Set(), new Set())
      ).toThrow(ProductRegistryValidationError)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('没有声明时生成物是空数组（不是缺键）', () => {
    const root = mkdtempSync(join(tmpdir(), 'boot-empty-'))
    try {
      const productDir = join(root, 'alpha')
      mkdirSync(productDir, { recursive: true })
      const registry = buildGeneratedProductRegistry([discovered('alpha', productDir, [])])
      expect(registry.rendererBootModules).toEqual([])
      expect(renderShellRegistryFile([], registry)).toContain('export const productRendererBootModules = [\n\n]')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('product service routes table', () => {
  const baseManifest = {
    id: 'sample-product',
    name: { 'zh-CN': '示例产品', 'en-US': 'Sample Product' },
    version: '0.0.1',
    shellContributions: { menuPages: [], settingsSections: [] },
    routes: [],
    navigation: [],
    settingsSections: [],
    serviceRoutes: [],
    tools: [],
    skills: [],
    agents: [],
    workflows: [],
    policies: [],
    evaluations: [],
    jobHandlers: [],
    migrations: []
  } as unknown as ProductManifest

  function discovered(productId: string, methods: readonly string[]) {
    return {
      productId,
      productDir: resolve(process.cwd(), 'products', productId),
      manifestPath: resolve(process.cwd(), 'products', productId, 'product.manifest.ts'),
      exportName: 'sampleProductManifest',
      manifest: {
        ...baseManifest,
        id: productId,
        serviceRoutes: methods.map((method) => ({ method }))
      } as ProductManifest
    }
  }

  it('renders every declared method to its owning product id', () => {
    const source = renderProductServiceRoutesFile([
      discovered('alpha', ['alpha.get', 'alpha.set']),
      discovered('beta', ['beta.query'])
    ])
    expect(source).toContain('"alpha.get": "alpha"')
    expect(source).toContain('"alpha.set": "alpha"')
    expect(source).toContain('"beta.query": "beta"')
    expect(source).toContain('as const satisfies Readonly<Record<string, string>>')
  })

  it('fails at generation time when two products declare the same method', () => {
    expect(() =>
      buildGeneratedProductRegistry([
        discovered('alpha', ['shared.get']),
        discovered('beta', ['shared.get'])
      ])
    ).toThrow(/Service route method "shared\.get" is declared by both "alpha" and "beta"/u)
  })

  it('writes productServiceRoutes.ts during generation', async () => {
    const outputDir = mkdtempSync(join(tmpdir(), 'product-service-routes-'))
    try {
      await generateProductRegistry({ workspaceRoot: process.cwd(), outputDir })
      const source = readFileSync(join(outputDir, 'productServiceRoutes.ts'), 'utf8')
      expect(source).toContain('"intelligence.demo.getState": "market-intelligence"')
      expect(source).toContain('"intelligence.queryLongShortRatio": "market-intelligence"')
    } finally {
      rmSync(outputDir, { recursive: true, force: true })
    }
  })
})
