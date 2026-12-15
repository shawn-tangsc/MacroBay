import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  REPO_ROOT,
  filesUnder,
  importSpecifiers,
  productTokens,
  repoPath
} from './boundaryScan'

/**
 * 平台不许知道产品：`platform/**` 与 `apps/desktop-shell/src/**` 里
 *
 * 1. **只允许** import 生成注册表（`@products/generated/*`，构建期产物）；
 *    任何解析到 `products/<id>/` 的 import / export-from / require / 动态 import 即红；
 * 2. **产品 id 一个字都不许出现**（代码与注释都算）。id 清单取自生成注册表的 `productIds`，
 *    不在这里手写——新增产品时守卫自动覆盖，不用改两份。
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

function offendersForTokens(tokens: readonly string[]): string[] {
  const offenders: string[] = []
  for (const root of SCANNED_ROOTS) {
    for (const file of filesUnder(join(REPO_ROOT, root))) {
      if (/\.test\.(ts|tsx)$/u.test(file)) continue
      const path = repoPath(file)
      const source = readFileSync(file, 'utf8')
      for (const token of tokens) {
        const pattern = new RegExp(`(^|[^\\w-])${token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}([^\\w-]|$)`, 'u')
        if (pattern.test(source)) offenders.push(`${path} names the product token "${token}"`)
      }
    }
  }
  return offenders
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

  it('never names a product in platform code or comments', () => {
    const tokens = productTokens()
    expect(tokens.length).toBeGreaterThan(0)
    expect(offendersForTokens(tokens)).toEqual([])
  })
})
