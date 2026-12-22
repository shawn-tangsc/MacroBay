import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  REPO_ROOT,
  filesUnder,
  importSpecifiers,
  productIdentityIds,
  productIdentityViolations,
  readScanned,
  repoPath
} from './boundaryScan'

/**
 * 平台不许知道产品：`platform/**` 与 `apps/desktop-shell/src/**` 里
 *
 * 1. **只允许** import 生成注册表（`@products/generated/*`，构建期产物）；
 *    任何解析到 `products/<id>/` 的 import / export-from / require / 动态 import 即红；
 * 2. **产品身份不许出现**：不按裸词匹配产品 id（`crypto` 是市场词、`node:crypto` 合法），
 *    只认身份形态（`products/<id>` / `@products/<id>`、`<id>.` 前缀、`jobDefinitionIdOf('<id>'` 等
 *    身份参数、`/<id>/` 路由前缀）。id 清单取自生成注册表的 `productIds`。
 *
 * 产品**设置面板 id** 也按同一把尺子：平台只许用「注册表里这条数据的 id」，不许拼它的短名
 * （`<productId>.<panelId>` 去掉产品前缀），那等于壳层记住某个产品的内部分区名。
 *
 * 测试文件只对 import 规则负责：用例可以拿产品 id 当夹具（真实集成断言），生产代码不行。
 *
 * 能力层的边界在同目录的 `dataLayerBoundary.test.ts`；两条守卫共用 `boundaryScan.ts` 的扫描与
 * 别名解析——各写一份，同一条 import 就会在一边红、一边绿，而没人知道哪边对。
 */
const SCANNED_ROOTS = ['platform', 'apps/desktop-shell/src'] as const
const ALLOWED_IMPORT_PREFIX = '@products/generated/'

function offendersForImports(): string[] {
  const offenders: string[] = []
  for (const root of SCANNED_ROOTS) {
    for (const file of filesUnder(join(REPO_ROOT, root))) {
      const path = repoPath(file)
      for (const { line, specifier } of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (!specifier.includes('products/')) continue
        if (specifier.startsWith(ALLOWED_IMPORT_PREFIX)) continue
        offenders.push(`${path}:${line} imports ${specifier}`)
      }
    }
  }
  return offenders
}

function offendersForProductIdentity(): string[] {
  const files = SCANNED_ROOTS.flatMap((root) =>
    readScanned(filesUnder(join(REPO_ROOT, root)).filter((file) => !/\.test\.(ts|tsx)$/u.test(file))))
  return productIdentityViolations(files, productIdentityIds())
}

describe('the platform does not know any product', () => {
  it('flags a product import but allows the generated registry', () => {
    const productImport = ['./products', 'sample-product', 'desktop', 'page'].join('/')
    expect(importSpecifiers(`import { x } from '${productImport}'`)).toEqual([
      { line: 1, specifier: productImport }
    ])
    expect(importSpecifiers("import { productIds } from '@products/generated/shellRegistry'")).toHaveLength(1)
  })

  it('never imports product code outside the generated registry', () => {
    expect(offendersForImports()).toEqual([])
  })

  it('never names a product identity in platform code or comments', () => {
    expect(productIdentityIds().length).toBeGreaterThan(0)
    expect(offendersForProductIdentity()).toEqual([])
  })

  it('does not flag a bare market word such as node:crypto or agentId crypto', () => {
    expect(productIdentityViolations([
      {
        path: 'platform/example.ts',
        source: "import crypto from 'node:crypto'\nconst agentId = 'crypto'\n// crypto trades as usual"
      }
    ], ['crypto'], [])).toEqual([])
  })

  it('shell never hardcodes a capability hidden page or its route (entry comes from generated registry data)', () => {
    const forbidden = ['derivatives', 'perp-cockpit', '/crypto/perp-cockpit', 'contract-cockpit-drawer']
    const files = readScanned(
      filesUnder(join(REPO_ROOT, 'apps/desktop-shell/src'))
        .filter((file) => !/\.test\.(ts|tsx)$/u.test(file))
    )
    const offenders: string[] = []
    for (const file of files) {
      for (const token of forbidden) {
        if (file.source.includes(token)) offenders.push(`${file.path} :: ${token}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('flags every product identity shape', () => {
    expect(productIdentityViolations([
      { path: 'platform/a.ts', source: "const p = '@products/crypto/desktop/page'" },
      { path: 'platform/b.ts', source: '// products/crypto lands here' },
      { path: 'platform/c.ts', source: "const id = 'crypto.briefing.failed'" },
      { path: 'platform/d.ts', source: "const id = `crypto.${'x'}`" },
      { path: 'platform/e.ts', source: "const id = jobDefinitionIdOf('crypto', 'runMarketAnalysis')" },
      { path: 'platform/f.ts', source: "const key = productNotificationActionKey('crypto', 'open-briefing')" },
      { path: 'platform/g.ts', source: "const route = '/crypto/intelligence'" }
    ], ['crypto'], [])).toEqual([
      'platform/a.ts names the product identity "crypto" (product path)',
      'platform/b.ts names the product identity "crypto" (product path)',
      'platform/c.ts names the product identity "crypto" (id prefix)',
      'platform/d.ts names the product identity "crypto" (id prefix)',
      'platform/e.ts names the product identity "crypto" (identity argument)',
      'platform/f.ts names the product identity "crypto" (identity argument)',
      'platform/g.ts names the product identity "crypto" (route prefix)'
    ])
  })
})
