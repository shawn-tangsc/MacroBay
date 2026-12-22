/**
 * 隐藏页（`hidden: true` + `capabilityId`）从产品清单到生成物的契约：
 *
 *  - 生成器逐字段透传（漏一次就只剩「不出侧栏」，首页却找不到落点）；
 *  - 未声明时键不存在（不是 `hidden: false`）；
 *  - 校验期拦住非布尔 hidden、非隐藏页配 capabilityId、能力不在产品 capabilities 内、
 *    跨产品重复的能力落点。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { ProductManifest, ProductMenuPageContribution } from '../product-manifest'
import { buildGeneratedProductRegistry, type DiscoveredProduct } from './generate'
import { renderShellRegistryFile } from './renderArtifacts'
import { ProductRegistryValidationError, validateDiscoveredProductManifest } from './validate'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

type PageFixture = Readonly<{
  id: string
  hidden?: unknown
  capabilityId?: unknown
}>

function discoveredProduct(
  root: string,
  productId: string,
  options: { pages: readonly PageFixture[]; capabilities?: readonly string[] }
): { product: DiscoveredProduct; manifest: ProductManifest } {
  const productDir = join(root, 'products', productId)
  const pages: unknown[] = []
  for (const page of options.pages) {
    const dir = join(productDir, 'desktop', 'pages', page.id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'index.ts'), 'export default function View() {}\n')
    pages.push({
      id: page.id,
      title: { 'zh-CN': `页 ${page.id}`, 'en-US': `Page ${page.id}` },
      icon: 'home',
      order: 10,
      module: `./desktop/pages/${page.id}`,
      ...(page.hidden === undefined ? {} : { hidden: page.hidden }),
      ...(page.capabilityId === undefined ? {} : { capabilityId: page.capabilityId })
    })
  }
  const manifest = {
    id: productId,
    name: { 'zh-CN': '样例产品', 'en-US': 'Sample product' },
    version: '0.1.0',
    capabilities: options.capabilities ?? [],
    shellContributions: {
      menuPages: pages as ProductMenuPageContribution[],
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
  const product: DiscoveredProduct = {
    productId,
    productDir,
    manifestPath: join(productDir, 'product.manifest.ts'),
    exportName: 'sampleProductManifest',
    manifest
  }
  return { product, manifest }
}

function validateOne(
  productId: string,
  product: DiscoveredProduct,
  manifest: ProductManifest
): void {
  validateDiscoveredProductManifest(
    productId,
    product.productDir,
    manifest,
    new Set(),
    new Set(),
    new Set()
  )
}

describe('隐藏菜单页（hidden + capabilityId）', () => {
  it('生成投影与生成文件都透传 hidden 与 capabilityId；未声明时键不存在', () => {
    const root = mkdtempSync(join(tmpdir(), 'hidden-menu-'))
    roots.push(root)
    const { product } = discoveredProduct(root, 'sample-addon', {
      capabilities: ['sample-cap'],
      pages: [
        { id: 'overview' },
        { id: 'cockpit', hidden: true, capabilityId: 'sample-cap' }
      ]
    })

    const registry = buildGeneratedProductRegistry([product])
    const cockpit = registry.menuEntries.find((entry) => entry.id === 'sample-addon.cockpit')
    const overview = registry.menuEntries.find((entry) => entry.id === 'sample-addon.overview')

    expect(cockpit?.hidden).toBe(true)
    expect(cockpit?.capabilityId).toBe('sample-cap')
    expect(overview).not.toHaveProperty('hidden')
    expect(overview).not.toHaveProperty('capabilityId')

    const source = renderShellRegistryFile([], registry)
    expect(source).toContain('    hidden: true,\n')
    expect(source).toContain('    capabilityId: "sample-cap",\n')
  })

  it('hidden 不是布尔值或写成 false 时在生成期报错', () => {
    const root = mkdtempSync(join(tmpdir(), 'hidden-menu-invalid-'))
    roots.push(root)

    const nonBoolean = discoveredProduct(root, 'sample-addon', {
      pages: [{ id: 'overview', hidden: 'yes' }]
    })
    expect(() => validateOne('sample-addon', nonBoolean.product, nonBoolean.manifest))
      .toThrow(ProductRegistryValidationError)

    const explicitFalse = discoveredProduct(root, 'sample-addon-false', {
      pages: [{ id: 'overview', hidden: false }]
    })
    expect(() => validateOne('sample-addon-false', explicitFalse.product, explicitFalse.manifest))
      .toThrow(/hidden must be true when declared/)
  })

  it('capabilityId 只能挂在 hidden: true 的页上，且必须在本产品 capabilities 内', () => {
    const root = mkdtempSync(join(tmpdir(), 'hidden-menu-capability-'))
    roots.push(root)

    const withoutHidden = discoveredProduct(root, 'sample-addon', {
      capabilities: ['sample-cap'],
      pages: [{ id: 'overview', capabilityId: 'sample-cap' }]
    })
    expect(() => validateOne('sample-addon', withoutHidden.product, withoutHidden.manifest))
      .toThrow(/capabilityId is only allowed when hidden is true/)

    const unknownCapability = discoveredProduct(root, 'sample-other', {
      capabilities: ['other-cap'],
      pages: [{ id: 'cockpit', hidden: true, capabilityId: 'sample-cap' }]
    })
    expect(() => validateOne('sample-other', unknownCapability.product, unknownCapability.manifest))
      .toThrow(/not declared in product capabilities/)
  })

  it('跨产品同一个 capabilityId 只允许一个隐藏页', () => {
    const root = mkdtempSync(join(tmpdir(), 'hidden-menu-duplicate-'))
    roots.push(root)
    const first = discoveredProduct(root, 'alpha', {
      capabilities: ['shared-cap'],
      pages: [{ id: 'first', hidden: true, capabilityId: 'shared-cap' }]
    })
    const second = discoveredProduct(root, 'beta', {
      capabilities: ['shared-cap'],
      pages: [{ id: 'second', hidden: true, capabilityId: 'shared-cap' }]
    })

    expect(() => buildGeneratedProductRegistry([first.product, second.product]))
      .toThrow(/Hidden menu page capabilityId "shared-cap" is declared by both/)
  })
})
