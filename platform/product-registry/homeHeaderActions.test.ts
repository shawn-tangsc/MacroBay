import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { ProductHomeHeaderActionContribution, ProductManifest } from '../product-manifest'
import { buildGeneratedProductRegistry } from './generate'
import { renderShellRegistryFile } from './renderArtifacts'
import { ProductRegistryValidationError, validateDiscoveredProductManifest } from './validate'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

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

function productDirWith(id: string, file = 'desktop/home/homeHeaderActions.tsx', source = 'export function HomeHeaderActions() { return null }\n'): string {
  const root = mkdtempSync(join(tmpdir(), 'home-header-actions-'))
  roots.push(root)
  const productDir = join(root, id)
  mkdirSync(join(productDir, 'desktop', 'home'), { recursive: true })
  writeFileSync(join(productDir, file), source)
  return productDir
}

function discovered(id: string, productDir: string, homeHeaderActions?: readonly ProductHomeHeaderActionContribution[]) {
  return {
    productId: id,
    productDir,
    manifestPath: join(productDir, 'product.manifest.ts'),
    exportName: 'sampleProductManifest',
    manifest: {
      ...baseManifest,
      id,
      shellContributions: {
        menuPages: [],
        settingsSections: [],
        ...(homeHeaderActions === undefined ? {} : { homeHeaderActions })
      }
    } as ProductManifest
  }
}

describe('home header actions contribution (§9.12)', () => {
  it('声明生成 id/productId/order/modulePath/exportName，并渲染成 productHomeHeaderActions', () => {
    const dir = productDirWith('alpha')
    const registry = buildGeneratedProductRegistry([
      discovered('alpha', dir, [{ id: 'actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 2 }])
    ])
    expect(registry.homeHeaderActions).toEqual([{
      id: 'alpha.actions',
      productId: 'alpha',
      order: 2,
      modulePath: './desktop/home/homeHeaderActions',
      exportName: 'HomeHeaderActions'
    }])
    const source = renderShellRegistryFile([], registry)
    expect(source).toContain('export const productHomeHeaderActions = [')
    expect(source).toContain('id: "alpha.actions"')
    expect(source).toContain('exportName: "HomeHeaderActions"')
    expect(source).toContain('load: () => import("../alpha/desktop/home/homeHeaderActions")')
    expect(source).toContain('] as const satisfies readonly GeneratedProductHomeHeaderActionEntry[]')
  })

  it('export 缺省按默认导出校验与生成（不写 exportName）', () => {
    const dir = productDirWith('alpha', 'desktop/home/homeHeaderActions.tsx', 'export default function HeaderActions() { return null }\n')
    const manifest = discovered('alpha', dir, [{ id: 'actions', module: './desktop/home/homeHeaderActions', order: 1 }]).manifest
    expect(() =>
      validateDiscoveredProductManifest('alpha', dir, manifest, new Set(), new Set(), new Set())
    ).not.toThrow()
    const registry = buildGeneratedProductRegistry([
      discovered('alpha', dir, [{ id: 'actions', module: './desktop/home/homeHeaderActions', order: 1 }])
    ])
    expect(registry.homeHeaderActions[0]).not.toHaveProperty('exportName')
    expect(renderShellRegistryFile([], registry)).not.toContain('exportName:')
  })

  it('id 重复、模块不存在、export 不存在都在校验期报错', () => {
    const duplicateDir = productDirWith('alpha')
    const duplicate = discovered('alpha', duplicateDir, [
      { id: 'actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 1 },
      { id: 'actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 2 }
    ]).manifest
    expect(() =>
      validateDiscoveredProductManifest('alpha', duplicateDir, duplicate, new Set(), new Set(), new Set())
    ).toThrow(/Duplicate home header action id/u)

    const missingModuleDir = productDirWith('alpha')
    const missingModule = discovered('alpha', missingModuleDir, [
      { id: 'actions', module: './desktop/home/notThere', export: 'HomeHeaderActions', order: 1 }
    ]).manifest
    expect(() =>
      validateDiscoveredProductManifest('alpha', missingModuleDir, missingModule, new Set(), new Set(), new Set())
    ).toThrow(ProductRegistryValidationError)

    const missingExportDir = productDirWith('alpha')
    const missingExport = discovered('alpha', missingExportDir, [
      { id: 'actions', module: './desktop/home/homeHeaderActions', export: 'DoesNotExist', order: 1 }
    ]).manifest
    expect(() =>
      validateDiscoveredProductManifest('alpha', missingExportDir, missingExport, new Set(), new Set(), new Set())
    ).toThrow(/Home header action export "DoesNotExist" not found/u)
  })

  it('两个产品都声明 → 生成期直接报错', () => {
    const alphaDir = productDirWith('alpha')
    const betaDir = productDirWith('beta')
    expect(() =>
      buildGeneratedProductRegistry([
        discovered('alpha', alphaDir, [{ id: 'actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 1 }]),
        discovered('beta', betaDir, [{ id: 'actions', module: './desktop/home/homeHeaderActions', export: 'HomeHeaderActions', order: 1 }])
      ])
    ).toThrow(/home header actions declared by more than one product: alpha, beta/u)
  })

  it('没有声明时生成物是空数组，不是缺键', () => {
    const dir = productDirWith('alpha')
    const registry = buildGeneratedProductRegistry([discovered('alpha', dir)])
    expect(registry.homeHeaderActions).toEqual([])
    expect(renderShellRegistryFile([], registry)).toContain('export const productHomeHeaderActions = [\n\n]')
  })
})
