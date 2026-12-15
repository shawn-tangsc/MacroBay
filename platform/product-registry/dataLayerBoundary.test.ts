import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  CAPABILITY_ROOT,
  PRODUCT_ROOT,
  REPO_ROOT,
  SHELL_SRC_ROOT,
  filesUnder,
  importSpecifiers,
  isUnder,
  productTokens,
  readScanned,
  resolveSpecifier,
  type ScannedFile
} from './boundaryScan'

/**
 * 三层边界守卫（`three-layer-topology.md` v2 §6 的 G1 / G2 / G3 / G5 / G6）。
 *
 * 依赖方向只有一条：`products/* → data-capabilities/* → platform/*`，反向边与同层横边都非法。
 *
 * **今天 `data-capabilities/` 里 0 个 `.ts`**，所以这几条在真实树上全是空转。空树上的绿不证明任何事，
 * 所以 S0 的验收不是「守卫绿」，是每条都往真实树里塞过一次违规、贴出红输出、再删掉。
 * 本文件下半部分的夹具用例只是补充：它们证明判据会判，不证明真实树被扫到了。
 *
 * 扫描是**文本**扫描，不是类型检查：注释里写一句 `fetch(` 也会红。这是故意的——边界守卫要在
 * 评审时给人一眼看懂的理由，而不是等 tsc 在某条路径上偶然报错。
 */

/** 跨根引用唯一允许的落点：`data-capabilities/<name>` 或它的 `index.ts`。 */
const CAPABILITY_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/[^/]+(?:/index(?:\\.tsx?)?)?$`, 'u')
/** 能力层的界面依赖：包名与仓库内的壳层源码根。 */
const UI_PACKAGE = /^(?:react|react-dom|antd|@ant-design|lucide-react)(?:\/|$)/u
/** 能力层不许自己发起的传输；出网只有 `platformFetch` / `platformWebSocket` 两条路。 */
const DIRECT_TRANSPORT_PACKAGE =
  /^(?:axios|ws|node-fetch|undici|got|http|https|node:http|node:https)(?:\/|$)/u
/**
 * 直连网络的调用形态。
 *
 * `platformFetch(` 的 `F` 是大写，正则（区分大小写）天然不命中——所以这里不需要白名单，
 * 也就不存在「白名单写漏一个新封装」这种假红。
 */
const DIRECT_CALLS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /\bfetch\s*\(/gu, label: 'fetch(' },
  { pattern: /\bnew\s+WebSocket\s*\(/gu, label: 'new WebSocket(' },
  { pattern: /\bnew\s+EventSource\s*\(/gu, label: 'new EventSource(' },
  { pattern: /\bnew\s+XMLHttpRequest\s*\(/gu, label: 'new XMLHttpRequest(' },
  { pattern: /\bhttps?\s*\.\s*(?:request|get)\s*\(/gu, label: 'http(s).request(' }
]

function tokenPattern(token: string): RegExp {
  return new RegExp(`(^|[^\\w-])${token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}([^\\w-]|$)`, 'u')
}

function lineAt(source: string, index: number): number {
  return source.slice(0, index).split('\n').length
}

/** G1：通用层不 import 能力层。 */
export function generalLayerImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (target !== undefined && isUnder(target, CAPABILITY_ROOT)) {
        offenders.push(`${path}:${line} imports ${specifier}（通用层 → 能力层）`)
      }
    }
  }
  return offenders
}

/** G2：能力层不 import 产品代码、也不许出现产品 id（产品 id 清单取自生成注册表）。 */
export function capabilityProductViolations(
  files: readonly ScannedFile[],
  tokens: readonly string[]
): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, CAPABILITY_ROOT)) continue
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (target !== undefined && isUnder(target, PRODUCT_ROOT)) {
        offenders.push(`${path}:${line} imports ${specifier}（能力层 → 产品层）`)
      }
    }
    // 用例可以拿产品 id 当夹具（真实集成断言），生产文件不行——与 productBoundary 同一条尺子。
    if (/\.test\.(?:ts|tsx)$/u.test(path)) continue
    for (const token of tokens) {
      if (tokenPattern(token).test(source)) offenders.push(`${path} names the product token "${token}"`)
    }
  }
  return offenders
}

/**
 * G3：跨根引用只能落在能力公开入口 `data-capabilities/<name>/index.ts`，深引内部文件即红。
 * 能力层**内部**互引不限（层内协作是能力自己的事）。
 */
export function deepCapabilityImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (isUnder(path, CAPABILITY_ROOT)) continue
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (target === undefined || !isUnder(target, CAPABILITY_ROOT)) continue
      if (CAPABILITY_ENTRY.test(target)) continue
      offenders.push(`${path}:${line} deep-imports ${specifier}（跨根只能走 index.ts）`)
    }
  }
  return offenders
}

/** G5：能力层不带界面——不许 `.tsx`，不许解析到 react / antd / 壳层源码根。 */
export function capabilityUiViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, CAPABILITY_ROOT)) continue
    if (path.endsWith('.tsx')) offenders.push(`${path} 是 .tsx（能力层不带界面）`)
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (UI_PACKAGE.test(specifier) || (target !== undefined && isUnder(target, SHELL_SRC_ROOT))) {
        offenders.push(`${path}:${line} imports ${specifier}（能力层不带界面）`)
      }
    }
  }
  return offenders
}

/** G6：能力层不直连网络——出现 `fetch(` / `new WebSocket(` / `http.request(` 等**调用**即红。 */
export function capabilityNetworkViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, CAPABILITY_ROOT)) continue
    for (const { line, specifier } of importSpecifiers(source)) {
      if (DIRECT_TRANSPORT_PACKAGE.test(specifier)) {
        offenders.push(`${path}:${line} imports ${specifier}（能力层直连网络）`)
      }
    }
    for (const { pattern, label } of DIRECT_CALLS) {
      pattern.lastIndex = 0
      for (let match = pattern.exec(source); match !== null; match = pattern.exec(source)) {
        offenders.push(
          `${path}:${lineAt(source, match.index)} calls ${label}（能力层直连网络，应走 platformFetch / platformWebSocket）`
        )
      }
    }
  }
  return offenders
}

function treeFiles(roots: readonly string[]): ScannedFile[] {
  return readScanned(roots.flatMap((root) => filesUnder(join(REPO_ROOT, root))))
}

/** 夹具：一行 `export … from '<说明符>'`。用模板拼，避免守卫把自己文件里的这行当成违规。 */
function fromSpecifier(specifier: string): string {
  return `export { thing } from '${specifier}'`
}

describe('the capability layer keeps the three-layer direction', () => {
  it('never lets the general layer import the capability layer (G1)', () => {
    const offenders = generalLayerImportViolations(treeFiles(['platform', SHELL_SRC_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('never lets the capability layer import product code or name a product (G2)', () => {
    const tokens = productTokens()
    expect(tokens.length).toBeGreaterThan(0)
    const offenders = capabilityProductViolations(treeFiles([CAPABILITY_ROOT]), tokens)
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('only lets a cross-root import hit a capability entry point (G3)', () => {
    const offenders = deepCapabilityImportViolations(treeFiles([PRODUCT_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('keeps the capability layer free of UI (G5)', () => {
    const offenders = capabilityUiViolations(treeFiles([CAPABILITY_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('keeps the capability layer off the network (G6)', () => {
    const offenders = capabilityNetworkViolations(treeFiles([CAPABILITY_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })
})

describe('the boundary rules themselves go red', () => {
  it('flags an alias import and a relative import from the general layer (G1)', () => {
    const offenders = generalLayerImportViolations([
      { path: 'platform/jobs/index.ts', source: fromSpecifier('@data-capabilities/calendar') },
      { path: 'apps/desktop-shell/src/main.ts', source: fromSpecifier('../../../data-capabilities/calendar') },
      { path: 'platform/jobs/other.ts', source: fromSpecifier('@platform/storage') }
    ])
    expect(offenders).toEqual([
      'platform/jobs/index.ts:1 imports @data-capabilities/calendar（通用层 → 能力层）',
      'apps/desktop-shell/src/main.ts:1 imports ../../../data-capabilities/calendar（通用层 → 能力层）'
    ])
  })

  it('flags a product import and a product token in the capability layer (G2)', () => {
    const offenders = capabilityProductViolations(
      [
        {
          path: 'data-capabilities/calendar/index.ts',
          source: fromSpecifier('@products/market-intelligence/service/intelligence/macro-market')
        },
        { path: 'data-capabilities/calendar/notes.ts', source: '// 数据源：market-intelligence' },
        { path: 'data-capabilities/calendar/notes.test.ts', source: '// 夹具：market-intelligence' }
      ],
      ['market-intelligence']
    )
    expect(offenders).toEqual([
      'data-capabilities/calendar/index.ts:1 imports @products/market-intelligence/service/intelligence/macro-market（能力层 → 产品层）',
      // 同一个文件里，说明符本身也带产品 id：两条都是真话，不去重——去重会让「只报一条」的修改看起来无害。
      'data-capabilities/calendar/index.ts names the product token "market-intelligence"',
      'data-capabilities/calendar/notes.ts names the product token "market-intelligence"'
    ])
  })

  it('flags a deep import into a capability but allows the entry point (G3)', () => {
    const offenders = deepCapabilityImportViolations([
      { path: 'products/market-intelligence/desktop/page.ts', source: fromSpecifier('@data-capabilities/calendar') },
      {
        path: 'products/market-intelligence/desktop/second.ts',
        source: fromSpecifier('@data-capabilities/calendar/internal/parse')
      },
      {
        path: 'data-capabilities/calendar/internal/a.ts',
        source: fromSpecifier('@data-capabilities/calendar/internal/b')
      }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/desktop/second.ts:1 deep-imports @data-capabilities/calendar/internal/parse（跨根只能走 index.ts）'
    ])
  })

  it('flags UI packages, shell sources and .tsx files in the capability layer (G5)', () => {
    const offenders = capabilityUiViolations([
      { path: 'data-capabilities/calendar/index.ts', source: fromSpecifier('react') },
      { path: 'data-capabilities/calendar/view.ts', source: fromSpecifier('@renderer/shell/page') },
      { path: 'data-capabilities/calendar/Panel.tsx', source: 'export const Panel = (): null => null' },
      { path: 'data-capabilities/calendar/store.ts', source: fromSpecifier('@platform/storage') }
    ])
    expect(offenders).toEqual([
      'data-capabilities/calendar/index.ts:1 imports react（能力层不带界面）',
      'data-capabilities/calendar/view.ts:1 imports @renderer/shell/page（能力层不带界面）',
      'data-capabilities/calendar/Panel.tsx 是 .tsx（能力层不带界面）'
    ])
  })

  it('flags direct transport calls and packages but allows platformFetch (G6)', () => {
    const offenders = capabilityNetworkViolations([
      { path: 'data-capabilities/calendar/index.ts', source: 'export const load = () => fetch("/x")' },
      { path: 'data-capabilities/calendar/ok.ts', source: 'export const load = () => platformFetch("/x")' },
      { path: 'data-capabilities/calendar/ws.ts', source: 'export const open = () => new WebSocket("wss://x")' },
      { path: 'data-capabilities/calendar/http.ts', source: 'export const load = () => https.request("https://x")' },
      { path: 'data-capabilities/calendar/client.ts', source: fromSpecifier('axios') }
    ])
    expect(offenders).toEqual([
      'data-capabilities/calendar/index.ts:1 calls fetch(（能力层直连网络，应走 platformFetch / platformWebSocket）',
      'data-capabilities/calendar/ws.ts:1 calls new WebSocket(（能力层直连网络，应走 platformFetch / platformWebSocket）',
      'data-capabilities/calendar/http.ts:1 calls http(s).request(（能力层直连网络，应走 platformFetch / platformWebSocket）',
      'data-capabilities/calendar/client.ts:1 imports axios（能力层直连网络）'
    ])
  })
})

describe('the capability alias is declared everywhere it has to be', () => {
  it('stays in tsconfig, tsconfig.products, vitest and both electron-vite bundles', () => {
    const tsconfig = readFileSync(join(REPO_ROOT, 'tsconfig.json'), 'utf8')
    const products = readFileSync(join(REPO_ROOT, 'tsconfig.products.json'), 'utf8')
    const vitest = readFileSync(join(REPO_ROOT, 'vitest.config.ts'), 'utf8')
    const vite = readFileSync(join(REPO_ROOT, 'electron.vite.config.ts'), 'utf8')
    expect(tsconfig).toContain('"@data-capabilities/*"')
    expect(tsconfig).toContain('data-capabilities/**/*.ts')
    expect(products).toContain('data-capabilities/**/*.ts')
    expect(vitest).toContain("'@data-capabilities'")
    // main 与 renderer 各一条；preload 不用能力层，真要用时再写第三条并改这里。
    expect(vite.match(/'@data-capabilities'/gu) ?? []).toHaveLength(2)
  })
})

describe('import parsing does not get fooled', () => {
  it('reads alias, relative, require and dynamic import forms', () => {
    const source = [
      'import { a } from "./local"',
      'export { b } from "../up"',
      'const c = require("./cjs")',
      'const d = await import("./lazy")'
    ].join('\n')
    expect(importSpecifiers(source)).toEqual([
      { line: 1, specifier: './local' },
      { line: 2, specifier: '../up' },
      { line: 3, specifier: './cjs' },
      { line: 4, specifier: './lazy' }
    ])
  })
})
