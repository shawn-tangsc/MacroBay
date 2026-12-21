import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import ts from 'typescript'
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
 * 依赖方向只有一条：`products/* → capabilities/* → platform/*`，反向边与同层横边都非法。
 *
 * **今天 `capabilities/` 里 0 个 `.ts`**，所以这几条在真实树上全是空转。空树上的绿不证明任何事，
 * 所以 S0 的验收不是「守卫绿」，是每条都往真实树里塞过一次违规、贴出红输出、再删掉。
 * 本文件下半部分的夹具用例只是补充：它们证明判据会判，不证明真实树被扫到了。
 *
 * 扫描是**文本**扫描，不是类型检查：注释里写一句 `fetch(` 也会红。这是故意的——边界守卫要在
 * 评审时给人一眼看懂的理由，而不是等 tsc 在某条路径上偶然报错。
 */

/** data-sources 的根：运行时入口 `index.ts` 与渲染层入口 `ui/index.ts`。 */
const DATA_SOURCES_ROOT = 'capabilities/data-sources'

/** 跨根引用唯一允许的落点：`capabilities/<name>` 或它的 `index.ts`。 */
const CAPABILITY_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/[^/]+(?:/index(?:\\.tsx?)?)?$`, 'u')
/** 能力包渲染层入口（设计 §2.3 的 `ui/index.ts`）：只给渲染层，主进程不得 import。 */
const CAPABILITY_UI_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/[^/]+/ui(?:/index(?:\\.tsx?)?)?$`, 'u')
/** 平台只读的生成注册表（设计 §10 G1 显式允许）：不是能力实现，只含声明与懒加载入口。 */
const CAPABILITY_GENERATED_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/generated/`, 'u')
/** data-sources 的渲染层入口（§3.1.1）：跨根只允许走到这一个 ui/ 目录入口。 */
const DATA_SOURCES_UI_ENTRY = new RegExp(`^${DATA_SOURCES_ROOT}/ui(?:/index(?:\\.tsx?)?)?$`, 'u')
/** data-sources 的浏览器安全纯值入口（§3.1.1 补充，Chief 2026-12-18）：跨根只允许走到这个入口。 */
const DATA_SOURCES_BROWSER_ENTRY = new RegExp(`^${DATA_SOURCES_ROOT}/browser(?:\\.ts)?$`, 'u')
/** event-watch 的浏览器安全纯值入口（E4）：渲染层只从这里取日历纯值，不引运行时入口的 node-only 模块。 */
const EVENT_WATCH_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/event-watch/browser(?:\\.ts)?$`, 'u')
/** funds-ledger 的浏览器安全纯契约入口（架构师 2026-12-19 裁）：按能力名允许，不做通配。 */
const FUNDS_LEDGER_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/funds-ledger/browser(?:\\.ts)?$`, 'u')
/** derivatives 的浏览器安全纯契约入口（2026-12-19）：产品契约渲染层只从这里取纯值。 */
const DERIVATIVES_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/derivatives/browser(?:\\.ts)?$`, 'u')
/** market-watch 的浏览器安全纯契约入口（2026-12-19）：产品契约壳与渲染层只从这里取纯值。 */
const MARKET_WATCH_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/market-watch/browser(?:\\.ts)?$`, 'u')
const MACRO_RESEARCH_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/macro-research/browser(?:\\.ts)?$`, 'u')
/** briefing 的浏览器安全纯值/存储读口入口（2026-12-19 卯兔）：只从这里取 briefing 的 browser 面。 */
const BRIEFING_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/briefing/browser(?:\\.ts)?$`, 'u')
/** sentiment 的浏览器安全纯契约入口（2026-12-19）：渲染层只从这里取纯值。 */
const SENTIMENT_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/sentiment/browser(?:\\.ts)?$`, 'u')
/** intelligence 的浏览器安全纯值入口（2026-12-20）：渲染层/主进程共用文本从这里取。 */
const INTELLIGENCE_BROWSER_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/intelligence/browser(?:\\.ts)?$`, 'u')
/** 能力包的纯数据声明入口：产品只从这里取身份行等纯数据，不得引实现（manifest 只 import agents/roles 数据）。 */
const CAPABILITY_MANIFEST_ENTRY = new RegExp(`^${CAPABILITY_ROOT}/[^/]+/capability\\.manifest(?:\\.ts)?$`, 'u')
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
      if (target !== undefined && isUnder(target, CAPABILITY_ROOT) && !CAPABILITY_GENERATED_ENTRY.test(target)) {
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
    // §4.1.9 裁定：拥有 handler 的能力包用 jobDefinitionIdOf(namespace, suffix) 声明迁移期 job id，
    // 此时 namespace 仍是产品旧前缀；只豁免这一处调用，A9/B4 改命名空间后收回。
    const sanctionedJobIds = source.replace(
      /jobDefinitionIdOf\(\s*(['"])[^'"]+\1\s*,\s*(['"])[^'"]+\2\s*\)/gu,
      'jobDefinitionIdOf(...)'
    )
    // 生成注册表里的 jobs[].id 是各能力 manifest 的声明投影，迁移期仍旧带产品前缀；
    // 只豁免 `"id": "<namespace>.<suffix>"` 这一形，生成物外的源码仍按原口径。
    const generatedDeclarations = path === 'capabilities/generated/capabilityRegistry.ts'
      || path === 'capabilities/generated/capabilityJobs.ts'
    const generatedAssembly = path === 'capabilities/generated/capabilityAssembly.ts'
    const scanned = generatedDeclarations
      ? sanctionedJobIds.replace(/"id":\s*"[a-z0-9-]+\.[A-Za-z0-9_.-]+"/gu, '"id": "<job-id>"')
      : generatedAssembly
        ? sanctionedJobIds.replace(/"[a-z0-9-]+\.[A-Za-z0-9_.:-]+"/gu, '"<declared-id>"')
        : sanctionedJobIds
    for (const token of tokens) {
      if (tokenPattern(token).test(scanned)) offenders.push(`${path} names the product token "${token}"`)
    }
  }
  return offenders
}

/**
 * G3：跨根引用只能落在能力公开入口 `capabilities/<name>/index.ts`，深引内部文件即红。
 * 能力层**内部**互引不限（层内协作是能力自己的事）。
 */
export function deepCapabilityImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (isUnder(path, CAPABILITY_ROOT)) continue
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (target === undefined || !isUnder(target, CAPABILITY_ROOT)) continue
      if (target === `${CAPABILITY_ROOT}/settings-hub`) {
        offenders.push(`${path}:${line} deep-imports ${specifier}（settings-hub 只给渲染层，经 @capabilities/settings-hub/ui）`)
        continue
      }
      if (
        CAPABILITY_ENTRY.test(target)
        || CAPABILITY_GENERATED_ENTRY.test(target)
        || CAPABILITY_UI_ENTRY.test(target)
        || DATA_SOURCES_UI_ENTRY.test(target)
        || DATA_SOURCES_BROWSER_ENTRY.test(target)
        || EVENT_WATCH_BROWSER_ENTRY.test(target)
        || FUNDS_LEDGER_BROWSER_ENTRY.test(target)
        || DERIVATIVES_BROWSER_ENTRY.test(target)
        || MARKET_WATCH_BROWSER_ENTRY.test(target)
        || MACRO_RESEARCH_BROWSER_ENTRY.test(target)
        || BRIEFING_BROWSER_ENTRY.test(target)
        || SENTIMENT_BROWSER_ENTRY.test(target)
        || INTELLIGENCE_BROWSER_ENTRY.test(target)
        || CAPABILITY_MANIFEST_ENTRY.test(target)
      ) continue
      offenders.push(`${path}:${line} deep-imports ${specifier}（跨根只能走 index.ts）`)
    }
  }
  return offenders
}

/**
 * G5（2026-12-18 放宽，设计 §10）：能力层可以带界面——允许 `.tsx`、react、antd、
 * `@platform/ui/**`；**仍禁**解析到 `products/**` 或 `apps/**` 的产品/壳内部代码。
 */
export function capabilityUiViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, CAPABILITY_ROOT)) continue
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (target !== undefined && (isUnder(target, PRODUCT_ROOT) || isUnder(target, SHELL_SRC_ROOT))) {
        offenders.push(`${path}:${line} imports ${specifier}（能力层不得 import 产品/壳内部代码）`)
      }
    }
  }
  return offenders
}

/**
 * G11（2026-12-18）：`capabilities/data-sources/` 不得反向 import 任何能力包。
 * 允许的方向只有能力包 → `@capabilities/data-sources/index.ts`；
 * 也不得在 data-sources 里持有日历 feed 之类的源项目录副本（同名表）。
 */
function importsWithMultiline(source: string, path: string): Array<{ line: number; specifier: string }> {
  const found: Array<{ line: number; specifier: string }> = importSpecifiers(source)
  // 多行 import/export 的 `from '...'` 与副作用 `import '...'` 单独兜底（行式正则看不到）。
  const patterns = [
    /(?:^|\n)\s*(?:import|export)[\s\S]*?from\s*['"]([^'"]+)['"]/gu,
    /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/gu
  ]
  for (const re of patterns) {
    for (const match of source.matchAll(re)) {
      const specifier = match[1]!
      const line = source.slice(0, (match.index ?? 0) + (match[0]?.length ?? 0)).split('\n').length
      if (!found.some((entry) => entry.specifier === specifier && entry.line === line)) found.push({ line, specifier })
    }
  }
  return found
}

export function dataSourceReverseImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, DATA_SOURCES_ROOT)) continue
    for (const { line, specifier } of importsWithMultiline(source, path)) {
      const target = resolveSpecifier(path, specifier)
      const namesCapability = specifier.startsWith('@capabilities/') || specifier.startsWith('@capabilities')
      const targetIsOtherCapability = target !== undefined && isUnder(target, CAPABILITY_ROOT) && !isUnder(target, DATA_SOURCES_ROOT)
      const relativeEscapes = specifier.startsWith('.') && target !== undefined && !isUnder(target, DATA_SOURCES_ROOT)
      if ((namesCapability && specifier !== '@capabilities/data-sources' && !resolveSpecifier(path, specifier)?.startsWith(`${DATA_SOURCES_ROOT}`))
        || targetIsOtherCapability || relativeEscapes) {
        offenders.push(`${path}:${line} imports ${specifier}（data-sources 不得反向 import 能力包，G11）`)
      }
    }
  }
  return offenders
}

/** G11 切分判据：日历 feed 表只在服务它的能力包里存在一份，data-sources 里出现同名表即红。 */
export function dataSourceCalendarCopyViolations(files: readonly ScannedFile[]): string[] {
  return files
    .filter(({ path }) => isUnder(path, DATA_SOURCES_ROOT))
    .filter(({ source }) => /(?:\b(?:export\s+)?(?:const|let|var|type|interface|function|class)\s+calendarFeedRegistry\b|from\s+['"][^'"]*calendarFeedRegistry['"])/u.test(source))
    .map(({ path }) => `${path} 持有 calendarFeedRegistry（应归 event-watch，data-sources 不留副本）`)
}

/**
 * G12（§3.1.1）：运行时入口 `data-sources/index.ts` 只给主进程/服务/能力用，
 * 不许静态导出或 import 任何 `./ui/*` 或 `.tsx`/`.css`（会把 react/antd/样式拖进主进程 bundle）。
 */
export function dataSourceRuntimeUiExportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (path !== `${DATA_SOURCES_ROOT}/index.ts`) continue
    for (const { line, specifier } of importsWithMultiline(source, path)) {
      const touchesUi = specifier === './ui'
        || specifier.startsWith('./ui/')
        || /\.(?:tsx|css)$/u.test(specifier)
      if (touchesUi) offenders.push(`${path}:${line} 静态引用 ${specifier}（运行时入口不得导出 UI/CSS，G12）`)
    }
  }
  return offenders
}

/** G13：渲染层源码不得 value-import data-sources 的运行时入口（node-only 模块会被拉进 renderer bundle）。 */
function rendererSource(path: string): boolean {
  return path.startsWith('apps/desktop-shell/src/renderer/')
    || /^products\/[^/]+\/desktop\//u.test(path)
    || path.startsWith('capabilities/data-sources/ui/')
}

function isRuntimeDataSourceSpecifier(path: string, specifier: string): boolean {
  if (specifier === '@capabilities/data-sources') return true
  const target = resolveSpecifier(path, specifier)
  return target === 'capabilities/data-sources'
    || target === 'capabilities/data-sources/index'
    || target === 'capabilities/data-sources/index.ts'
}

/** 从一段源码里找出对运行时入口的值导入（`import type` 与内联 `type` 都不算值导入）。 */
function runtimeDataSourceValueImports(path: string, source: string): Array<{ line: number; specifier: string }> {
  const found: Array<{ line: number; specifier: string }> = []
  const lines = source.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const first = lines[index]!.trim()
    if (!/^(?:import|export)\b/u.test(first)) continue
    let statement = first
    let end = index
    while (
      !/from\s*['"]/u.test(statement)
      && !/^import\s*['"]/u.test(statement)
      && !/[;}]$/u.test(statement)
      && end + 1 < lines.length
      && !/^(?:import|export)\b/u.test(lines[end + 1]!.trim())
    ) {
      end += 1
      statement += `\n${lines[end]!.trim()}`
    }
    const fromMatch = /from\s*['"]([^'"]+)['"]/u.exec(statement)
    const bareMatch = /^import\s*['"]([^'"]+)['"]/u.exec(statement)
    const specifier = fromMatch?.[1] ?? bareMatch?.[1]
    if (specifier === undefined || !isRuntimeDataSourceSpecifier(path, specifier)) {
      index = end
      continue
    }
    if (/^(?:import|export)\s+type\s/u.test(statement)) {
      index = end
      continue
    }
    const brace = /\{([\s\S]*?)\}/u.exec(statement)
    let value = false
    if (brace !== null) {
      const prefix = statement.slice(0, brace.index)
      value = /(?:import|export)\s+[A-Za-z_$*\s,]+$/u.test(prefix.replace(/\s+/gu, ' ').trim() + ' ')
      const items = brace[1]!.split(',').map((item) => item.trim()).filter(Boolean)
      if (items.some((item) => !/^type\s/u.test(item))) value = true
    } else {
      value = true
    }
    if (value) found.push({ line: index + 1, specifier })
    index = end
  }
  return found
}

export function rendererDataSourceRuntimeValueViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!rendererSource(path)) continue
    for (const { line, specifier } of runtimeDataSourceValueImports(path, source)) {
      offenders.push(`${path}:${line} value-imports ${specifier}（渲染层不得 value-import data-sources 运行时入口，走 @capabilities/data-sources/ui；G13）`)
    }
  }
  return offenders
}

/**
 * G14（语言守卫）：`capabilities/intelligence/**` 不得依赖 `@platform/settings`。
 * 语言由调用方注入；能力包直接读设置会把设置面拖进可复用能力。
 */
export function intelligencePlatformSettingsViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, 'capabilities/intelligence')) continue
    const seen = new Set<string>()
    for (const { line, specifier } of [...importsWithMultiline(source, path), ...importSpecifiers(source)]) {
      const key = `${line}:${specifier}`
      if (seen.has(key)) continue
      seen.add(key)
      const target = resolveSpecifier(path, specifier)
      const touchesSettings = specifier === '@platform/settings'
        || specifier.startsWith('@platform/settings/')
        || target === 'platform/settings'
        || target?.startsWith('platform/settings/') === true
      if (touchesSettings) {
        offenders.push(`${path}:${line} imports ${specifier}（capabilities/intelligence 不得依赖 @platform/settings，语言由调用方注入）`)
      }
    }
  }
  return offenders
}

/**
 * 运行时 import/export 与字面量动态 `import()`（跳过 type-only；类型位置的 `import('x').T`
 * 不是运行时依赖）。用 TypeScript AST 判，避免正则把类型注解当运行时边。
 */
function runtimeImportSpecifiers(source: string, fileName = 'source.tsx'): Array<{ line: number; specifier: string }> {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind)
  const found: Array<{ line: number; specifier: string }> = []
  const add = (position: number, specifier: string): void => {
    found.push({ line: sourceFile.getLineAndCharacterOfPosition(position).line + 1, specifier })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const named = clause?.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings)
        ? clause.namedBindings.elements
        : undefined
      const hasRuntimeBinding = clause === undefined
        || clause.name !== undefined
        || (clause.namedBindings !== undefined && ts.isNamespaceImport(clause.namedBindings))
        || (named !== undefined && named.some((element) => !element.isTypeOnly))
      if (!(clause?.isTypeOnly === true) && hasRuntimeBinding) {
        add(node.moduleSpecifier.getStart(sourceFile), node.moduleSpecifier.text)
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause
      const allTypeOnly = node.isTypeOnly
        || (clause !== undefined && ts.isNamedExports(clause) && clause.elements.length > 0
          && clause.elements.every((element) => element.isTypeOnly))
      if (!allTypeOnly) add(node.moduleSpecifier.getStart(sourceFile), node.moduleSpecifier.text)
    } else if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length >= 1
      && ts.isStringLiteral(node.arguments[0]!)
    ) {
      add(node.arguments[0]!.getStart(sourceFile), node.arguments[0]!.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  found.sort((left, right) => left.line - right.line)
  return found
}

/** 在内存文件表里按 tsconfig 别名与相对路径解析一个 import 说明符。 */
function resolveImportedModule(
  byPath: ReadonlyMap<string, string>,
  fromPath: string,
  specifier: string
): string | undefined {
  const resolved = resolveSpecifier(fromPath, specifier)
  if (resolved === undefined) return undefined
  const candidates = /\.(?:[cm]?tsx?|jsx?)$/u.test(resolved)
    ? [resolved]
    : [`${resolved}.ts`, `${resolved}.tsx`, `${resolved}.mts`, `${resolved}/index.ts`, `${resolved}/index.tsx`]
  return candidates.find((candidate) => byPath.has(candidate))
}

/** 沿 import/export-from 走传递依赖，返回途中的每条边（含不解析的外部包与 node: 内置）。 */
function importEdgesOf(
  byPath: ReadonlyMap<string, string>,
  entry: string
): Array<{ from: string; line: number; specifier: string }> {
  const seen = new Set<string>([entry])
  const queue = [entry]
  const edges: Array<{ from: string; line: number; specifier: string }> = []
  while (queue.length > 0) {
    const file = queue.shift()!
    const source = byPath.get(file)
    if (source === undefined) continue
    for (const { line, specifier } of runtimeImportSpecifiers(source, file)) {
      edges.push({ from: file, line, specifier })
      const target = resolveImportedModule(byPath, file, specifier)
      if (target === undefined || seen.has(target)) continue
      seen.add(target)
      queue.push(target)
    }
  }
  return edges
}

const FORBIDDEN_BROWSER_IMPORT = /^(?:react|react-dom|antd)(?:\/|$)/u

/**
 * G15：每个能力包的 `browser.ts` 是给渲染层的安全入口——传递依赖里不许出现 `node:*`、
 * react/antd，也不许 import 自己的 `index.ts`。
 */
export function capabilityBrowserEntryViolations(files: readonly ScannedFile[]): string[] {
  const byPath = new Map(files.map((file) => [file.path, file.source]))
  const offenders: string[] = []
  for (const path of byPath.keys()) {
    const match = /^capabilities\/([^/]+)\/browser\.ts$/u.exec(path)
    if (match === null) continue
    const ownIndex = `capabilities/${match[1]}/index.ts`
    for (const edge of importEdgesOf(byPath, path)) {
      if (edge.specifier.startsWith('node:')) {
        offenders.push(`${path} browser 入口拖入 node 依赖：${edge.from}:${edge.line} -> ${edge.specifier}`)
      } else if (FORBIDDEN_BROWSER_IMPORT.test(edge.specifier)) {
        offenders.push(`${path} browser 入口拖入 react/antd：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
      if (resolveImportedModule(byPath, edge.from, edge.specifier) === ownIndex) {
        offenders.push(`${path} browser 入口 import 自己的 index.ts：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
    }
  }
  return offenders
}

/**
 * G15′：每个能力包的渲染层入口 `capabilities/<pkg>/ui/index.ts` 的传递闭包不许出现 `node:*`，
 * 也不许 import 自己的 `index.ts`；react/antd 允许。
 */
export function capabilityUiEntryViolations(files: readonly ScannedFile[]): string[] {
  const byPath = new Map(files.map((file) => [file.path, file.source]))
  const offenders: string[] = []
  for (const path of byPath.keys()) {
    const match = /^capabilities\/([^/]+)\/ui\/index\.ts$/u.exec(path)
    if (match === null) continue
    const ownIndex = `capabilities/${match[1]}/index.ts`
    for (const edge of importEdgesOf(byPath, path)) {
      if (edge.specifier.startsWith('node:')) {
        offenders.push(`${path} ui 入口拖入 node 依赖：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
      const target = resolveImportedModule(byPath, edge.from, edge.specifier)
      if (target !== undefined && /\.test\.(?:ts|tsx)$/u.test(target)) {
        offenders.push(`${path} ui 入口拖入测试文件：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
      if (target === ownIndex) {
        offenders.push(`${path} ui 入口 import 自己的 index.ts：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
    }
  }
  return offenders
}

/**
 * G15″：能力包设置目录 `capabilities/<pkg>/settings/**` 是渲染层代码，传递闭包不许出现
 * `node:*`、不许 import 自己包根 `index.ts`（react/antd 允许）；同样根 `index.ts` 也不得
 * import/export `settings/`（设置只经 `ui/index.ts` 转出）。没建 `settings/` 的包不受影响。
 */
export function capabilitySettingsEntryViolations(files: readonly ScannedFile[]): string[] {
  const byPath = new Map(files.map((file) => [file.path, file.source]))
  const offenders: string[] = []
  const reported = new Set<string>()
  for (const path of byPath.keys()) {
    const match = /^capabilities\/([^/]+)\/settings\/.+\.(?:ts|tsx)$/u.exec(path)
    if (match === null || /\.test\.(?:ts|tsx)$/u.test(path)) continue
    const ownIndex = `capabilities/${match[1]}/index.ts`
    for (const { line, specifier } of importSpecifiers(byPath.get(path) ?? '')) {
      const target = resolveSpecifier(path, specifier)
      if (target === undefined) continue
      if (target === 'capabilities/settings-hub' || target.startsWith('capabilities/settings-hub/')) {
        offenders.push(`${path}:${line} 设置组件不得 import settings-hub（不造环）`)
      }
    }
    for (const edge of importEdgesOf(byPath, path)) {
      const key = `${edge.from}:${edge.line}:${edge.specifier}`
      if (reported.has(key)) continue
      if (edge.specifier.startsWith('node:')) {
        reported.add(key)
        offenders.push(`${path} settings 入口拖入 node 依赖：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
      if (resolveImportedModule(byPath, edge.from, edge.specifier) === ownIndex) {
        reported.add(`${key}:own-index`)
        offenders.push(`${path} settings 入口 import 自己的 index.ts：${edge.from}:${edge.line} -> ${edge.specifier}`)
      }
    }
  }
  for (const path of byPath.keys()) {
    const match = /^capabilities\/([^/]+)\/index\.ts$/u.exec(path)
    if (match === null) continue
    const settingsPrefix = `capabilities/${match[1]}/settings/`
    const source = byPath.get(path) ?? ''
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      if (target === undefined || !target.startsWith(settingsPrefix)) continue
      offenders.push(`${path}:${line} 运行时入口不得 import/export settings/（设置只给渲染层，经 ui/index.ts 转出）`)
    }
  }
  return offenders
}

/**
 * G17：从渲染层入口 `apps/desktop-shell/src/renderer/src/main.tsx` 沿运行时 import
 * （含字面量动态 `import()`）做传递闭包；闭包里出现 `node:*` 即红并打印完整链。
 */
export const KNOWN_RENDERER_NODE_LEAKS: Readonly<Record<string, number>> = {}

export function rendererNodeLeakViolations(
  files: readonly ScannedFile[],
  baseline: Readonly<Record<string, number>> = {}
): string[] {
  const entry = 'apps/desktop-shell/src/renderer/src/main.tsx'
  const byPath = new Map(files.map((file) => [file.path, file.source]))
  if (!byPath.has(entry)) return [`${entry}: 渲染入口文件不在扫描集合里（G17）`]
  const visited = new Set<string>([entry])
  const queue: Array<{ file: string; chain: readonly string[] }> = [{ file: entry, chain: [entry] }]
  const matches: string[] = []
  while (queue.length > 0) {
    const { file, chain } = queue.shift()!
    const source = byPath.get(file) ?? ''
    for (const { line, specifier } of runtimeImportSpecifiers(source, file)) {
      if (specifier.startsWith('node:')) {
        matches.push(`渲染层运行时闭包碰到 node 模块：${chain.join(' -> ')}:${line} -> ${specifier}`)
        continue
      }
      const target = resolveImportedModule(byPath, file, specifier)
      if (target === undefined || visited.has(target)) continue
      visited.add(target)
      queue.push({ file: target, chain: [...chain, target] })
    }
  }
  const counts = new Map<string, number>()
  const offenders: string[] = []
  for (const message of matches) {
    const seen = (counts.get(message) ?? 0) + 1
    counts.set(message, seen)
    if (seen > (baseline[message] ?? 0)) offenders.push(message)
  }
  return offenders
}

/** 主进程侧文件：平台主进程/预加载、壳主进程入口、产品 service 与脚本都跑在 Node 侧。 */
function isMainProcessFile(path: string): boolean {
  return isUnder(path, 'platform/desktop/main')
    || isUnder(path, 'platform/desktop/preload')
    || isUnder(path, 'apps/desktop-shell/src/main')
    || path === 'apps/desktop-shell/src/main.ts'
    || isUnder(path, 'scripts')
    || /^products\/[^/]+\/service(?:\/|$)/u.test(path)
}

/** G12：主进程侧不得 import data-sources 的渲染层入口（`@capabilities/data-sources/ui`）。 */
export function mainProcessDataSourceUiImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isMainProcessFile(path)) continue
    for (const { line, specifier } of importsWithMultiline(source, path)) {
      const target = resolveSpecifier(path, specifier)
      const touchesUi = specifier === '@capabilities/data-sources/ui'
        || specifier.startsWith('@capabilities/data-sources/ui/')
        || target === `${DATA_SOURCES_ROOT}/ui`
        || target?.startsWith(`${DATA_SOURCES_ROOT}/ui/`) === true
      if (touchesUi) offenders.push(`${path}:${line} imports ${specifier}（主进程不得 import data-sources 渲染层入口，G12）`)
    }
  }
  return offenders
}

/**
 * G12（能力渲染层入口）：主进程侧不得 import 能力包的 `ui/` 或 `settings/` 渲染层入口
 * （生产文件；测试文件不随主进程打包，允许为了组件测试直接引用组件）。
 */
export function mainProcessCapabilityRendererImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isMainProcessFile(path) || /\.test\.(?:ts|tsx)$/u.test(path)) continue
    for (const { line, specifier } of importsWithMultiline(source, path)) {
      const target = resolveSpecifier(path, specifier)
      if (target === undefined || !/^capabilities\/[^/]+\/(?:ui|settings)(?:\/|$)/u.test(target)) continue
      offenders.push(`${path}:${line} imports ${specifier}（主进程不得 import 能力包渲染层入口 ui/settings，G12）`)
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

const SHARED_CONTRACTS_ROOT = 'capabilities/shared-contracts'
/** B1-shared 的公共只读语义函数：全仓只允许在 shared-contracts 有一处定义，别处只能转出。 */
const SHARED_READ_SEMANTICS_FUNCTIONS = ['observation', 'mergeDomainObservation', 'safeProject', 'safeQuery', 'fact'] as const

/**
 * B1-shared（2026-12-20）：shared-contracts 是能力层共用的底座，不得运行时 import 任何能力包
 * （type-only 不产生运行时边，允许）。
 */
export function sharedContractsCapabilityImportViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, SHARED_CONTRACTS_ROOT)) continue
    for (const { line, specifier } of runtimeImportSpecifiers(source, path)) {
      const target = resolveSpecifier(path, specifier)
      if (target === undefined || !isUnder(target, CAPABILITY_ROOT) || isUnder(target, SHARED_CONTRACTS_ROOT)) continue
      offenders.push(`${path}:${line} imports ${specifier}（shared-contracts 不得运行时 import 能力包）`)
    }
  }
  return offenders
}

/**
 * B1-shared：同一函数全仓只允许一个定义，且必须在 shared-contracts。按定义模式扫（函数声明
 * 与导出的箭头函数常量，跳过测试夹具），别处的同名文件只许 `export ... from` 转出。
 */
export function sharedReadSemanticsDefinitionViolations(
  files: readonly ScannedFile[],
  functions: readonly string[] = SHARED_READ_SEMANTICS_FUNCTIONS
): string[] {
  const scans = functions.map((name) => ({
    name,
    patterns: [
      new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+${name}\\s*[<(]`, 'gu'),
      new RegExp(`(?:^|\\n)[ \\t]*export\\s+const\\s+${name}\\s*=\\s*(?:async\\s+)?\\(`, 'gu')
    ]
  }))
  const hitsByName = new Map<string, Array<{ path: string; line: number }>>(functions.map((name) => [name, []]))
  for (const { path, source } of files) {
    if (/\.test\.(?:ts|tsx)$/u.test(path)) continue
    for (const { name, patterns } of scans) {
      for (const pattern of patterns) {
        for (const match of source.matchAll(pattern)) {
          hitsByName.get(name)!.push({ path, line: source.slice(0, match.index ?? 0).split('\n').length })
        }
      }
    }
  }
  const offenders: string[] = []
  for (const name of functions) {
    const hits = hitsByName.get(name)!
    if (hits.length === 0) {
      offenders.push(`missing ${name} definition in ${SHARED_CONTRACTS_ROOT}（公共只读语义必须有且仅有一处实现）`)
    }
    for (const hit of hits) {
      if (!isUnder(hit.path, SHARED_CONTRACTS_ROOT)) {
        offenders.push(`${hit.path}:${hit.line} defines ${name}（公共只读语义只允许在 ${SHARED_CONTRACTS_ROOT} 定义，别处只能转出）`)
      }
    }
    const sharedHits = hits.filter((hit) => isUnder(hit.path, SHARED_CONTRACTS_ROOT))
    for (const extra of sharedHits.slice(1)) {
      offenders.push(`${extra.path}:${extra.line} redefines ${name}（同一函数全仓只允许一个定义）`)
    }
  }
  return offenders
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

describe('shared-contracts stay below the capability layer (B1-shared)', () => {
  it('has zero runtime import of any capability package', () => {
    const offenders = sharedContractsCapabilityImportViolations(treeFiles([SHARED_CONTRACTS_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('flags a runtime import of a capability package, allows type-only (red fixture)', () => {
    const offenders = sharedContractsCapabilityImportViolations([
      { path: 'capabilities/shared-contracts/bad.ts', source: "import { x } from '@capabilities/briefing/browser'" },
      { path: 'capabilities/shared-contracts/bad-relative.ts', source: "import '../../capabilities/event-watch/browser'" },
      { path: 'capabilities/shared-contracts/type-only.ts', source: "import type { AnalysisDomain } from '@capabilities/briefing/browser'" }
    ])
    expect(offenders).toEqual([
      'capabilities/shared-contracts/bad.ts:1 imports @capabilities/briefing/browser（shared-contracts 不得运行时 import 能力包）',
      'capabilities/shared-contracts/bad-relative.ts:1 imports ../../capabilities/event-watch/browser（shared-contracts 不得运行时 import 能力包）'
    ])
  })

  it('defines each shared read-semantics function exactly once, inside shared-contracts', () => {
    const offenders = sharedReadSemanticsDefinitionViolations(treeFiles([CAPABILITY_ROOT, 'platform', PRODUCT_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('flags a second definition outside shared-contracts (red fixture)', () => {
    const offenders = sharedReadSemanticsDefinitionViolations([
      { path: 'capabilities/shared-contracts/analysisFact.ts', source: 'export function fact<T>(domain: T) { return domain }' },
      { path: 'products/market-intelligence/service/old.ts', source: 'export function fact(domain: string) { return domain }' },
      { path: 'platform/ai/old.ts', source: 'export const safeQuery = async (q: () => Promise<unknown>) => q()' }
    ], ['fact', 'safeQuery'])
    expect(offenders).toEqual([
      'products/market-intelligence/service/old.ts:1 defines fact（公共只读语义只允许在 capabilities/shared-contracts 定义，别处只能转出）',
      'platform/ai/old.ts:1 defines safeQuery（公共只读语义只允许在 capabilities/shared-contracts 定义，别处只能转出）'
    ])
  })
})

describe('the boundary rules themselves go red', () => {
  it('flags an alias import and a relative import from the general layer (G1)', () => {
    const offenders = generalLayerImportViolations([
      { path: 'platform/jobs/index.ts', source: fromSpecifier('@capabilities/calendar') },
      { path: 'apps/desktop-shell/src/main.ts', source: fromSpecifier('../../../capabilities/calendar') },
      { path: 'platform/jobs/other.ts', source: fromSpecifier('@platform/storage') }
    ])
    expect(offenders).toEqual([
      'platform/jobs/index.ts:1 imports @capabilities/calendar（通用层 → 能力层）',
      'apps/desktop-shell/src/main.ts:1 imports ../../../capabilities/calendar（通用层 → 能力层）'
    ])
  })

  it('allows the generated capability registry in the general layer (G1 exception)', () => {
    const offenders = generalLayerImportViolations([
      {
        path: 'platform/agent-hall/contracts/capabilityRoster.ts',
        source: fromSpecifier('@capabilities/generated/capabilityRegistry')
      },
      {
        path: 'platform/agent-hall/contracts/capabilityRoster.ts',
        source: fromSpecifier('@platform/capability-registry/types')
      }
    ])
    expect(offenders).toEqual([])
  })

  it('flags a product import and a product token in the capability layer (G2)', () => {
    const offenders = capabilityProductViolations(
      [
        {
          path: 'capabilities/calendar/index.ts',
          source: fromSpecifier('@products/market-intelligence/service/intelligence/macro-market')
        },
        { path: 'capabilities/calendar/notes.ts', source: '// 数据源：market-intelligence' },
        { path: 'capabilities/calendar/notes.test.ts', source: '// 夹具：market-intelligence' }
      ],
      ['market-intelligence']
    )
    expect(offenders).toEqual([
      'capabilities/calendar/index.ts:1 imports @products/market-intelligence/service/intelligence/macro-market（能力层 → 产品层）',
      // 同一个文件里，说明符本身也带产品 id：两条都是真话，不去重——去重会让「只报一条」的修改看起来无害。
      'capabilities/calendar/index.ts names the product token "market-intelligence"',
      'capabilities/calendar/notes.ts names the product token "market-intelligence"'
    ])
  })

  it('flags a deep import into a capability but allows the entry point (G3)', () => {
    const offenders = deepCapabilityImportViolations([
      { path: 'products/market-intelligence/desktop/page.ts', source: fromSpecifier('@capabilities/calendar') },
      {
        path: 'products/market-intelligence/desktop/second.ts',
        source: fromSpecifier('@capabilities/calendar/internal/parse')
      },
      {
        path: 'capabilities/calendar/internal/a.ts',
        source: fromSpecifier('@capabilities/calendar/internal/b')
      }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/desktop/second.ts:1 deep-imports @capabilities/calendar/internal/parse（跨根只能走 index.ts）'
    ])
  })

  it('allows the data-sources renderer entry but flags deeper ui imports (G3)', () => {
    const offenders = deepCapabilityImportViolations([
      { path: 'products/market-intelligence/desktop/page.tsx', source: fromSpecifier('@capabilities/data-sources') },
      { path: 'products/market-intelligence/desktop/page2.tsx', source: fromSpecifier('@capabilities/data-sources/ui') },
      { path: 'products/market-intelligence/desktop/page3.tsx', source: fromSpecifier('@capabilities/data-sources/ui/index.ts') },
      { path: 'products/market-intelligence/desktop/page4.tsx', source: fromSpecifier('@capabilities/data-sources/ui/ProviderDetail') }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/desktop/page4.tsx:1 deep-imports @capabilities/data-sources/ui/ProviderDetail（跨根只能走 index.ts）'
    ])
  })

  it('allows capability manifest data entries but flags deeper imports (G3)', () => {
    const offenders = deepCapabilityImportViolations([
      {
        path: 'products/market-intelligence/contracts/agentRoles.ts',
        source: fromSpecifier('@capabilities/we-media/capability.manifest')
      },
      {
        path: 'products/market-intelligence/contracts/agentRoles2.ts',
        source: fromSpecifier('@capabilities/we-media/capability.manifest.ts')
      },
      {
        path: 'products/market-intelligence/contracts/bad.ts',
        source: fromSpecifier('@capabilities/we-media/contracts/thing')
      }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/contracts/bad.ts:1 deep-imports @capabilities/we-media/contracts/thing（跨根只能走 index.ts）'
    ])
  })

  it('allows the intelligence browser pure entry but flags deeper contract imports (G3)', () => {
    const offenders = deepCapabilityImportViolations([
      { path: 'products/market-intelligence/desktop/page.tsx', source: fromSpecifier('@capabilities/intelligence/browser') },
      {
        path: 'products/market-intelligence/desktop/page2.tsx',
        source: fromSpecifier('@capabilities/intelligence/contracts/newsInterpretationTemplateText')
      }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/desktop/page2.tsx:1 deep-imports @capabilities/intelligence/contracts/newsInterpretationTemplateText（跨根只能走 index.ts）'
    ])
  })

  it('flags direct capability settings imports as deep imports while allowing ui/index, and G2/G5 cover settings (G3/G2/G5)', () => {
    const offenders = deepCapabilityImportViolations([
      { path: 'products/market-intelligence/desktop/page.tsx', source: fromSpecifier('@capabilities/demo/settings') },
      { path: 'products/market-intelligence/desktop/page2.tsx', source: fromSpecifier('@capabilities/demo/settings/index.ts') },
      { path: 'products/market-intelligence/desktop/page3.tsx', source: fromSpecifier('@capabilities/demo/settings/Panel') },
      { path: 'products/market-intelligence/desktop/page4.tsx', source: fromSpecifier('@capabilities/demo/ui') }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/desktop/page.tsx:1 deep-imports @capabilities/demo/settings（跨根只能走 index.ts）',
      'products/market-intelligence/desktop/page2.tsx:1 deep-imports @capabilities/demo/settings/index.ts（跨根只能走 index.ts）',
      'products/market-intelligence/desktop/page3.tsx:1 deep-imports @capabilities/demo/settings/Panel（跨根只能走 index.ts）'
    ])
    const productOffenders = capabilityProductViolations([
      { path: 'capabilities/demo/settings/Panel.tsx', source: "import { x } from '@products/market-intelligence/desktop/x'" },
      { path: 'capabilities/demo/settings/ok.ts', source: "export const name = 'not a token'" }
    ], ['market-intelligence'])
    expect(productOffenders).toEqual([
      'capabilities/demo/settings/Panel.tsx:1 imports @products/market-intelligence/desktop/x（能力层 → 产品层）',
      'capabilities/demo/settings/Panel.tsx names the product token "market-intelligence"'
    ])
    const uiOffenders = capabilityUiViolations([
      { path: 'capabilities/demo/settings/Panel.tsx', source: fromSpecifier('@platform/ui/components/state') },
      { path: 'capabilities/demo/settings/bad.ts', source: fromSpecifier('@products/market-intelligence/desktop/x') }
    ])
    expect(uiOffenders).toEqual([
      'capabilities/demo/settings/bad.ts:1 imports @products/market-intelligence/desktop/x（能力层不得 import 产品/壳内部代码）'
    ])
    const settingsHubRoot = deepCapabilityImportViolations([
      { path: 'products/market-intelligence/desktop/page5.tsx', source: fromSpecifier('@capabilities/settings-hub') },
      { path: 'products/market-intelligence/desktop/page6.tsx', source: fromSpecifier('@capabilities/settings-hub/ui') }
    ])
    expect(settingsHubRoot).toEqual([
      'products/market-intelligence/desktop/page5.tsx:1 deep-imports @capabilities/settings-hub（settings-hub 只给渲染层，经 @capabilities/settings-hub/ui）'
    ])
  })

  it('allows UI packages and .tsx in capabilities but still flags product and shell internals (G5)', () => {
    const offenders = capabilityUiViolations([
      { path: 'capabilities/calendar/index.ts', source: fromSpecifier('react') },
      { path: 'capabilities/calendar/index.ts', source: fromSpecifier('antd') },
      { path: 'capabilities/calendar/index.ts', source: fromSpecifier('@platform/ui/components/state') },
      { path: 'capabilities/calendar/Panel.tsx', source: 'export const Panel = (): null => null' },
      { path: 'capabilities/calendar/view.ts', source: fromSpecifier('@renderer/shell/page') },
      { path: 'capabilities/calendar/bad.ts', source: fromSpecifier('@products/market-intelligence/desktop/thing') }
    ])
    expect(offenders).toEqual([
      'capabilities/calendar/view.ts:1 imports @renderer/shell/page（能力层不得 import 产品/壳内部代码）',
      'capabilities/calendar/bad.ts:1 imports @products/market-intelligence/desktop/thing（能力层不得 import 产品/壳内部代码）'
    ])
  })

  it('flags direct transport calls and packages but allows platformFetch (G6)', () => {
    const offenders = capabilityNetworkViolations([
      { path: 'capabilities/calendar/index.ts', source: 'export const load = () => fetch("/x")' },
      { path: 'capabilities/calendar/ok.ts', source: 'export const load = () => platformFetch("/x")' },
      { path: 'capabilities/calendar/ws.ts', source: 'export const open = () => new WebSocket("wss://x")' },
      { path: 'capabilities/calendar/http.ts', source: 'export const load = () => https.request("https://x")' },
      { path: 'capabilities/calendar/client.ts', source: fromSpecifier('axios') }
    ])
    expect(offenders).toEqual([
      'capabilities/calendar/index.ts:1 calls fetch(（能力层直连网络，应走 platformFetch / platformWebSocket）',
      'capabilities/calendar/ws.ts:1 calls new WebSocket(（能力层直连网络，应走 platformFetch / platformWebSocket）',
      'capabilities/calendar/http.ts:1 calls http(s).request(（能力层直连网络，应走 platformFetch / platformWebSocket）',
      'capabilities/calendar/client.ts:1 imports axios（能力层直连网络）'
    ])
  })
})

describe('data-sources never reaches into another capability package (G11)', () => {
  it('never lets data-sources import another capability package or hold a calendar feed copy', () => {
    const dataSourceFiles = treeFiles([DATA_SOURCES_ROOT])
    expect(dataSourceFiles.length).toBeGreaterThan(0)
    const offenders = dataSourceReverseImportViolations(dataSourceFiles)
    expect(offenders, offenders.join('\n')).toEqual([])
    const copies = dataSourceCalendarCopyViolations(dataSourceFiles)
    expect(copies, copies.join('\n')).toEqual([])
  })

  it('flags an alias or relative import into another capability and allows the public data-sources entry', () => {
    const offenders = dataSourceReverseImportViolations([
      { path: 'capabilities/data-sources/application/bad.ts', source: fromSpecifier('@capabilities/event-watch') },
      { path: 'capabilities/data-sources/application/bad2.ts', source: fromSpecifier('../../event-watch/calendarFeedRegistry') },
      { path: 'capabilities/data-sources/application/ok.ts', source: fromSpecifier('@capabilities/data-sources') },
      { path: 'capabilities/data-sources/application/ok2.ts', source: fromSpecifier('./sourceCatalog') }
    ])
    expect(offenders).toEqual([
      'capabilities/data-sources/application/bad.ts:1 imports @capabilities/event-watch（data-sources 不得反向 import 能力包，G11）',
      'capabilities/data-sources/application/bad2.ts:1 imports ../../event-watch/calendarFeedRegistry（data-sources 不得反向 import 能力包，G11）'
    ])
    const copies = dataSourceCalendarCopyViolations([
      { path: 'capabilities/data-sources/application/calendar.ts', source: 'export const calendarFeedRegistry = {}' },
      { path: 'capabilities/data-sources/application/other.ts', source: 'export const x = 1' }
    ])
    expect(copies).toEqual(['capabilities/data-sources/application/calendar.ts 持有 calendarFeedRegistry（应归 event-watch，data-sources 不留副本）'])
  })
})

describe('data-sources runtime and renderer entries stay apart (G12)', () => {
  it('keeps UI/CSS out of the runtime entry and out of main-process files', () => {
    const all = treeFiles([CAPABILITY_ROOT, 'platform/desktop', 'apps/desktop-shell/src', 'products', 'scripts'])
    const runtimeOffenders = dataSourceRuntimeUiExportViolations(all)
    expect(runtimeOffenders, runtimeOffenders.join('\n')).toEqual([])
    const mainOffenders = mainProcessDataSourceUiImportViolations(all)
    expect(mainOffenders, mainOffenders.join('\n')).toEqual([])
  })

  it('flags UI exports from the runtime entry (red fixture)', () => {
    const offenders = dataSourceRuntimeUiExportViolations([
      {
        path: 'capabilities/data-sources/index.ts',
        source: [
          "export { Panel } from './ui/Panel'",
          "export * from './ui/index.tsx'",
          "import './ui/style.css'",
          "export { value } from './application/value'"
        ].join('\n')
      }
    ])
    expect(offenders).toEqual([
      'capabilities/data-sources/index.ts:1 静态引用 ./ui/Panel（运行时入口不得导出 UI/CSS，G12）',
      'capabilities/data-sources/index.ts:2 静态引用 ./ui/index.tsx（运行时入口不得导出 UI/CSS，G12）',
      'capabilities/data-sources/index.ts:3 静态引用 ./ui/style.css（运行时入口不得导出 UI/CSS，G12）'
    ])
  })

  it('flags main-process imports of the renderer entry but allows renderer files', () => {
    const offenders = mainProcessDataSourceUiImportViolations([
      { path: 'platform/desktop/main/app.ts', source: fromSpecifier('@capabilities/data-sources/ui') },
      { path: 'products/market-intelligence/service/intelligence/pipeline.ts', source: fromSpecifier('@capabilities/data-sources/ui') },
      { path: 'products/market-intelligence/desktop/pages/intelligence/index.tsx', source: fromSpecifier('@capabilities/data-sources/ui') },
      { path: 'scripts/probe.mts', source: fromSpecifier('@capabilities/data-sources/ui') }
    ])
    expect(offenders).toEqual([
      'platform/desktop/main/app.ts:1 imports @capabilities/data-sources/ui（主进程不得 import data-sources 渲染层入口，G12）',
      'products/market-intelligence/service/intelligence/pipeline.ts:1 imports @capabilities/data-sources/ui（主进程不得 import data-sources 渲染层入口，G12）',
      'scripts/probe.mts:1 imports @capabilities/data-sources/ui（主进程不得 import data-sources 渲染层入口，G12）'
    ])
  })

  it('declares the renderer alias only in renderer configs', () => {
    const vitest = readFileSync(join(REPO_ROOT, 'vitest.config.ts'), 'utf8')
    const vite = readFileSync(join(REPO_ROOT, 'electron.vite.config.ts'), 'utf8')
    const split = vite.indexOf('\n  renderer: {')
    expect(split).toBeGreaterThan(0)
    const mainConfig = vite.slice(0, split)
    const rendererConfig = vite.slice(split)
    expect(mainConfig).not.toContain("'@capabilities/data-sources/ui': resolve")
    expect(mainConfig).toContain('blockDataSourcesUi')
    expect(rendererConfig).toContain("'@capabilities/data-sources/ui'")
    expect(vitest).toContain("'@capabilities/data-sources/ui'")
  })
})

describe('renderer never value-imports the data-sources runtime entry (G13)', () => {
  it('renderer code and data-sources UI value-import only the browser-safe renderer entry', () => {
    const files = treeFiles([
      'capabilities/data-sources/ui',
      'products/market-intelligence/desktop',
      'apps/desktop-shell/src/renderer'
    ])
    const offenders = rendererDataSourceRuntimeValueViolations(files)
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('flags value imports from the runtime entry and allows type-only imports and the UI entry', () => {
    const offenders = rendererDataSourceRuntimeValueViolations([
      {
        path: 'products/market-intelligence/desktop/page.tsx',
        source: "import { syncRunsCsv } from '@capabilities/data-sources'\nimport type { SyncRunRow } from '@capabilities/data-sources'"
      },
      {
        path: 'capabilities/data-sources/ui/Panel.tsx',
        source: "import { type SourceView, catalogMarkerClass } from '@capabilities/data-sources'"
      },
      {
        path: 'products/market-intelligence/desktop/ok.tsx',
        source: "import { healthStateBadge } from '@capabilities/data-sources/ui'\nimport { type AgentView } from '@capabilities/data-sources'"
      },
      {
        path: 'apps/desktop-shell/src/renderer/src/page.tsx',
        source: "import { something } from '../../../../../capabilities/data-sources/index'"
      }
    ])
    expect(offenders).toEqual([
      'products/market-intelligence/desktop/page.tsx:1 value-imports @capabilities/data-sources（渲染层不得 value-import data-sources 运行时入口，走 @capabilities/data-sources/ui；G13）',
      'capabilities/data-sources/ui/Panel.tsx:1 value-imports @capabilities/data-sources（渲染层不得 value-import data-sources 运行时入口，走 @capabilities/data-sources/ui；G13）',
      'apps/desktop-shell/src/renderer/src/page.tsx:1 value-imports ../../../../../capabilities/data-sources/index（渲染层不得 value-import data-sources 运行时入口，走 @capabilities/data-sources/ui；G13）'
    ])
  })
})

describe('intelligence never depends on platform settings (language guard, G14)', () => {
  it('capabilities/intelligence imports no @platform/settings', () => {
    const files = treeFiles(['capabilities/intelligence'])
    const offenders = intelligencePlatformSettingsViolations(files)
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('flags aliased, relative and dynamic imports of platform settings', () => {
    const offenders = intelligencePlatformSettingsViolations([
      {
        path: 'capabilities/intelligence/index.ts',
        source: "import { settings } from '@platform/settings'\nimport type { Language } from '@platform/settings/store'"
      },
      {
        path: 'capabilities/intelligence/sub/a.ts',
        source: "import '../../../platform/settings'"
      },
      {
        path: 'capabilities/intelligence/sub/b.ts',
        source: "export const load = () => import('@platform/settings')"
      }
    ])
    expect(offenders).toEqual([
      'capabilities/intelligence/index.ts:1 imports @platform/settings（capabilities/intelligence 不得依赖 @platform/settings，语言由调用方注入）',
      'capabilities/intelligence/index.ts:2 imports @platform/settings/store（capabilities/intelligence 不得依赖 @platform/settings，语言由调用方注入）',
      'capabilities/intelligence/sub/a.ts:1 imports ../../../platform/settings（capabilities/intelligence 不得依赖 @platform/settings，语言由调用方注入）',
      'capabilities/intelligence/sub/b.ts:1 imports @platform/settings（capabilities/intelligence 不得依赖 @platform/settings，语言由调用方注入）'
    ])
  })
})

/**
 * G18（2026-12-19）：舆情渲染层搬进 `capabilities/intelligence/ui/` 之后，包内 UI
 * 不得再碰产品实现、浏览器全局 `window.` 或 preload。四条都按文本扫描（注释也算），
 * 反向夹具逐条证明判据会判。
 */
const INTELLIGENCE_UI_ROOT = 'capabilities/intelligence/ui'
const INTELLIGENCE_UI_FORBIDDEN: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /@products\//u, label: '@products/' },
  { pattern: /(^|[^\w@-])products\//u, label: 'products/' },
  { pattern: /\bwindow\./u, label: 'window.' },
  { pattern: /@platform\/desktop\/preload/u, label: '@platform/desktop/preload' }
]

export function intelligenceUiProductViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, INTELLIGENCE_UI_ROOT)) continue
    source.split('\n').forEach((line, index) => {
      for (const { pattern, label } of INTELLIGENCE_UI_FORBIDDEN) {
        if (pattern.test(line)) {
          offenders.push(`${path}:${index + 1} 命中 ${label}（能力包 UI 不得依赖产品实现 / window / preload）`)
        }
      }
    })
  }
  return offenders
}

describe('intelligence UI stays inside the capability package (G18)', () => {
  it('capabilities/intelligence/ui hits none of @products/, products/, window., @platform/desktop/preload', () => {
    const offenders = intelligenceUiProductViolations(treeFiles([INTELLIGENCE_UI_ROOT]))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('flags each forbidden form in the capability UI tree', () => {
    const offenders = intelligenceUiProductViolations([
      { path: 'capabilities/intelligence/ui/a.ts', source: "import { x } from '@products/market-intelligence/desktop/x'" },
      { path: 'capabilities/intelligence/ui/b.ts', source: "const p = 'products/market-intelligence/desktop/x'" },
      { path: 'capabilities/intelligence/ui/c.ts', source: 'const v = window.platform' },
      { path: 'capabilities/intelligence/ui/d.ts', source: "import '@platform/desktop/preload'" },
      { path: 'capabilities/intelligence/ui/ok/e.ts', source: 'export const ok = 1' }
    ])
    expect(offenders).toEqual([
      'capabilities/intelligence/ui/a.ts:1 命中 @products/（能力包 UI 不得依赖产品实现 / window / preload）',
      'capabilities/intelligence/ui/b.ts:1 命中 products/（能力包 UI 不得依赖产品实现 / window / preload）',
      'capabilities/intelligence/ui/c.ts:1 命中 window.（能力包 UI 不得依赖产品实现 / window / preload）',
      'capabilities/intelligence/ui/d.ts:1 命中 @platform/desktop/preload（能力包 UI 不得依赖产品实现 / window / preload）'
    ])
  })
})

describe('capability entries and renderer runtime closure stay off node modules (G15/G15′/G15″/G17)', () => {
  it('every capability browser.ts transitively avoids node:/react/antd and its own index', () => {
    const offenders = capabilityBrowserEntryViolations(treeFiles(['capabilities']))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('every capability ui/index.ts transitively avoids node and its own index, while allowing react/antd', () => {
    const offenders = capabilityUiEntryViolations(treeFiles(['capabilities']))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('every capability settings/** transitively avoids node and its own index, while allowing react/antd (G15″)', () => {
    const offenders = capabilitySettingsEntryViolations(treeFiles(['capabilities']))
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('main-process files never import capability ui/settings renderer entries', () => {
    const offenders = mainProcessCapabilityRendererImportViolations(
      treeFiles([CAPABILITY_ROOT, 'platform/desktop', 'apps/desktop-shell/src', 'products', 'scripts'])
    )
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('the renderer runtime closure from main.tsx never reaches a node module', () => {
    const offenders = rendererNodeLeakViolations(
      treeFiles(['capabilities', 'products', 'platform', SHELL_SRC_ROOT]),
      KNOWN_RENDERER_NODE_LEAKS
    )
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('flags a browser entry that pulls a node module through a store or imports its own index', () => {
    const files: ScannedFile[] = [
      { path: 'capabilities/demo/browser.ts', source: "export { createStore } from './store/demoStore'" },
      { path: 'capabilities/demo/store/demoStore.ts', source: "import { DatabaseSync } from 'node:sqlite'\nexport const createStore = DatabaseSync" },
      { path: 'capabilities/demo-self/browser.ts', source: "export { thing } from './index'" },
      { path: 'capabilities/demo-self/index.ts', source: 'export const thing = 1' }
    ]
    const offenders = capabilityBrowserEntryViolations(files)
    expect(offenders).toContain(
      'capabilities/demo/browser.ts browser 入口拖入 node 依赖：capabilities/demo/store/demoStore.ts:1 -> node:sqlite'
    )
    expect(offenders.some((line) => line.startsWith('capabilities/demo-self/browser.ts') && line.includes('自己的 index.ts'))).toBe(true)
  })

  it('flags a capability ui entry that pulls a node module or imports its own index', () => {
    const files: ScannedFile[] = [
      { path: 'capabilities/demo/ui/index.ts', source: "import { read } from './dep'" },
      { path: 'capabilities/demo/ui/dep.ts', source: "import { DatabaseSync } from 'node:sqlite'\nexport const read = DatabaseSync" },
      { path: 'capabilities/self-ui/ui/index.ts', source: "export { thing } from '../index'" },
      { path: 'capabilities/self-ui/index.ts', source: 'export const thing = 1' },
      { path: 'capabilities/test-ui/ui/index.ts', source: "export * from './panel.test'" },
      { path: 'capabilities/test-ui/ui/panel.test.ts', source: "export const thing = 1" },
      { path: 'capabilities/ok/ui/index.ts', source: "import React from 'react'\nimport { Button } from 'antd'\nexport { React, Button }" }
    ]
    const offenders = capabilityUiEntryViolations(files)
    expect(offenders).toContain(
      'capabilities/demo/ui/index.ts ui 入口拖入 node 依赖：capabilities/demo/ui/dep.ts:1 -> node:sqlite'
    )
    expect(offenders).toContain(
      'capabilities/test-ui/ui/index.ts ui 入口拖入测试文件：capabilities/test-ui/ui/index.ts:1 -> ./panel.test'
    )
    expect(offenders.some((line) => line.startsWith('capabilities/self-ui/ui/index.ts') && line.includes('自己的 index.ts'))).toBe(true)
    expect(offenders.filter((line) => line.startsWith('capabilities/ok/'))).toEqual([])
  })

  it('flags a capability settings tree that pulls a node module or imports its own index, ignoring packages without settings', () => {
    const files: ScannedFile[] = [
      { path: 'capabilities/demo/settings/Panel.tsx', source: "import { read } from './dep'" },
      { path: 'capabilities/demo/settings/dep.ts', source: "import { DatabaseSync } from 'node:sqlite'\nexport const read = DatabaseSync" },
      { path: 'capabilities/self-settings/settings/Panel.tsx', source: "export { thing } from '../index'" },
      { path: 'capabilities/self-settings/index.ts', source: 'export const thing = 1' },
      { path: 'capabilities/root-leak/index.ts', source: "export { Panel } from './settings/Panel'" },
      { path: 'capabilities/root-leak/settings/Panel.tsx', source: 'export function Panel() { return null }' },
      { path: 'capabilities/cycle-leak/settings/Panel.tsx', source: fromSpecifier('@capabilities/settings-hub/ui') },
      { path: 'capabilities/ok-settings/settings/Panel.tsx', source: "import React from 'react'\nimport { Button } from 'antd'\nexport { React, Button }" },
      { path: 'capabilities/no-settings/index.ts', source: 'export const nothing = 1' }
    ]
    const offenders = capabilitySettingsEntryViolations(files)
    expect(offenders).toContain(
      'capabilities/demo/settings/Panel.tsx settings 入口拖入 node 依赖：capabilities/demo/settings/dep.ts:1 -> node:sqlite'
    )
    expect(offenders.some((line) => line.startsWith('capabilities/self-settings/settings/Panel.tsx') && line.includes('自己的 index.ts'))).toBe(true)
    expect(offenders).toContain(
      'capabilities/root-leak/index.ts:1 运行时入口不得 import/export settings/（设置只给渲染层，经 ui/index.ts 转出）'
    )
    expect(offenders).toContain(
      'capabilities/cycle-leak/settings/Panel.tsx:1 设置组件不得 import settings-hub（不造环）'
    )
    expect(offenders.filter((line) => line.startsWith('capabilities/ok-settings/') || line.startsWith('capabilities/no-settings/'))).toEqual([])
  })

  it('flags main-process imports of capability ui/settings entries and allows renderer/test files', () => {
    const offenders = mainProcessCapabilityRendererImportViolations([
      { path: 'platform/desktop/main/app.ts', source: fromSpecifier('@capabilities/demo/settings') },
      { path: 'products/market-intelligence/service/intelligence/pipeline.ts', source: fromSpecifier('@capabilities/demo/ui') },
      { path: 'platform/desktop/main/some.test.ts', source: fromSpecifier('@capabilities/demo/settings') },
      { path: 'products/market-intelligence/desktop/page.tsx', source: fromSpecifier('@capabilities/demo/settings') }
    ])
    expect(offenders).toEqual([
      'platform/desktop/main/app.ts:1 imports @capabilities/demo/settings（主进程不得 import 能力包渲染层入口 ui/settings，G12）',
      'products/market-intelligence/service/intelligence/pipeline.ts:1 imports @capabilities/demo/ui（主进程不得 import 能力包渲染层入口 ui/settings，G12）'
    ])
    const vite = readFileSync(join(REPO_ROOT, 'electron.vite.config.ts'), 'utf8')
    expect(vite).toContain('(?:ui|settings)')
  })

  it('flags node modules reachable from main.tsx with the full chain, including literal dynamic import()', () => {
    const entry = 'apps/desktop-shell/src/renderer/src/main.tsx'
    const files: ScannedFile[] = [
      { path: entry, source: "import './a'\nvoid import('./b')" },
      { path: 'apps/desktop-shell/src/renderer/src/a.ts', source: "export { hash } from './a2'" },
      { path: 'apps/desktop-shell/src/renderer/src/a2.ts', source: "import { createHash } from 'node:crypto'\nexport const hash = createHash" },
      { path: 'apps/desktop-shell/src/renderer/src/b.ts', source: "export { rf } from './b2'" },
      { path: 'apps/desktop-shell/src/renderer/src/b2.ts', source: "const { readFile } = await import('node:fs')\nexport const rf = readFile" }
    ]
    const offenders = rendererNodeLeakViolations(files)
    expect(offenders).toHaveLength(2)
    expect(offenders[0]).toBe(
      `渲染层运行时闭包碰到 node 模块：${entry} -> apps/desktop-shell/src/renderer/src/a.ts -> apps/desktop-shell/src/renderer/src/a2.ts:1 -> node:crypto`
    )
    expect(offenders[1]).toBe(
      `渲染层运行时闭包碰到 node 模块：${entry} -> apps/desktop-shell/src/renderer/src/b.ts -> apps/desktop-shell/src/renderer/src/b2.ts:1 -> node:fs`
    )
  })
})

describe('the capability alias is declared everywhere it has to be', () => {
  it('stays in tsconfig, tsconfig.products, vitest and both electron-vite bundles', () => {
    const tsconfig = readFileSync(join(REPO_ROOT, 'tsconfig.json'), 'utf8')
    const products = readFileSync(join(REPO_ROOT, 'tsconfig.products.json'), 'utf8')
    const vitest = readFileSync(join(REPO_ROOT, 'vitest.config.ts'), 'utf8')
    const vite = readFileSync(join(REPO_ROOT, 'electron.vite.config.ts'), 'utf8')
    expect(tsconfig).toContain('"@capabilities/*"')
    expect(tsconfig).toContain('capabilities/**/*.ts')
    expect(products).toContain('capabilities/**/*.ts')
    expect(vitest).toContain("'@capabilities'")
    // main 与 renderer 各一条；preload 不用能力层，真要用时再写第三条并改这里。
    expect(vite.match(/'@capabilities'/gu) ?? []).toHaveLength(2)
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
