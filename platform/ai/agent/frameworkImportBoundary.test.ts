import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * 产品与共享层不许直接 import agent 框架实现（2026-12-17 用户同意，方案 §3.2 / §6 S0）。
 *
 * 判据：`products/**`、`platform/**`（`platform/ai/agent/frameworks/**` 自身与
 * `platform/ai/agent/capabilities/**` 门面除外）、
 * `apps/desktop-shell/src/**`、`packages/**`、`services/**`、`data-capabilities/**`
 * 内的源码，不许有 import / export-from / require / 动态 import 解析到
 * `platform/ai/agent/frameworks/**`。类型 import 也算：S1a 就是先把纯类型改走
 * 门面，框架实现只允许框架自己的目录、`capabilities/**` 门面与装配点（提供方注册点）知道。
 *
 * `BASELINE`（`frameworkImportBaseline.json`）是迁移前就存在的旧直引，按
 * 「文件 -> 说明符」精确钉住：**只许变短**。同一个文件里再加一条别的框架依赖照样红；
 * 某个文件迁移干净后，对应基线条目必须同笔删除（stale 条目也是一条红）。
 * 基线清零后对产品与壳零容忍。
 *
 * 判据是 AST 里的模块边，不是文本里出现过：注释、字符串里提到框架路径不算
 * （例如壳测试里 `read('platform/ai/agent/frameworks/dsh/...')` 不是依赖边）。
 */
const ROOT = process.cwd()
const FRAMEWORK_ROOT = resolve(ROOT, 'platform/ai/agent/frameworks')
/** 框架无关能力门面：唯一允许内部委托到当前提供方实现的平台层目录（§3.1）。 */
const CAPABILITIES_ROOT = resolve(ROOT, 'platform/ai/agent/capabilities')
const SCAN_ROOTS = [
  'products',
  'platform',
  'apps/desktop-shell/src',
  'packages',
  'services',
  'data-capabilities'
] as const
const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', 'build', 'coverage', '.git'])
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u

type ImportEdge = Readonly<{
  /** 相对仓库根，正斜杠。 */
  file: string
  line: number
  specifier: string
  /** 解析后的绝对路径（`@platform/*` 与相对路径都解析；别名为 undefined）。 */
  target: string | undefined
}>

const BASELINE_PATH = join(ROOT, 'platform/ai/agent/frameworkImportBaseline.json')

function loadBaseline(): readonly string[] {
  const parsed = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as { entries?: unknown }
  if (!Array.isArray(parsed.entries) || parsed.entries.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${BASELINE_PATH} 缺少 entries: string[]`)
  }
  return parsed.entries as string[]
}

function screenshot(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue
    const absolute = join(dir, name)
    const stat = statSync(absolute)
    if (stat.isDirectory()) {
      if (absolute === FRAMEWORK_ROOT || absolute === CAPABILITIES_ROOT) continue
      screenshot(absolute, out)
    } else if (SOURCE_FILE.test(name) && !name.endsWith('.d.ts')) {
      out.push(absolute)
    }
  }
  return out
}

/** 一份源码里的 import / export-from / require / 动态 import（AST，不认注释里的提及）。 */
export function importEdgesOf(file: string, source: string): ImportEdge[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const rel = relative(ROOT, file).split(sep).join('/')
  const edges: ImportEdge[] = []
  const push = (node: ts.Node, specifier: string): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    edges.push({
      file: rel,
      line: line + 1,
      specifier,
      target: resolveImportTarget(file, specifier)
    })
  }
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      push(statement, statement.moduleSpecifier.text)
      continue
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      push(statement, statement.moduleSpecifier.text)
      continue
    }
    if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      statement.moduleReference.expression !== undefined &&
      ts.isStringLiteralLike(statement.moduleReference.expression)
    ) {
      push(statement, statement.moduleReference.expression.text)
    }
  }
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require'
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
      const argument = node.arguments[0]
      if ((isRequire || isDynamicImport) && argument !== undefined && ts.isStringLiteralLike(argument)) {
        push(node, argument.text)
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(sourceFile)
  return edges
}

function resolveImportTarget(file: string, specifier: string): string | undefined {
  if (specifier.startsWith('@platform/')) {
    return resolve(ROOT, 'platform', specifier.slice('@platform/'.length))
  }
  if (specifier.startsWith('.')) return resolve(dirname(file), specifier)
  return undefined
}

function pointsIntoFrameworks(edge: ImportEdge): boolean {
  if (edge.target === undefined) return false
  return edge.target === FRAMEWORK_ROOT || edge.target.startsWith(`${FRAMEWORK_ROOT}${sep}`)
}

/** 全部直引框架实现的模块边，按「文件 -> 说明符」归一。扫描一次，多处断言复用。 */
let cachedEdges: Array<{ key: string; line: number }> | undefined

export function frameworkImportEdges(): Array<{ key: string; line: number }> {
  if (cachedEdges !== undefined) return cachedEdges
  const found: Array<{ key: string; line: number }> = []
  for (const root of SCAN_ROOTS) {
    let files: string[]
    try {
      files = screenshot(join(ROOT, root))
    } catch {
      continue
    }
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      // 快筛：指向 frameworks 的说明符一定含这个词；跳过它就不用为无关文件建 AST。
      if (!source.includes('frameworks')) continue
      for (const edge of importEdgesOf(file, source)) {
        if (!pointsIntoFrameworks(edge)) continue
        found.push({ key: `${edge.file} -> ${edge.specifier}`, line: edge.line })
      }
    }
  }
  cachedEdges = found
  return found
}

describe('产品与共享层不许直接 import agent 框架实现', () => {
  it('recognises real module edges, and ignores comments and string mentions', () => {
    const probe = join(ROOT, 'platform/ai/agent/capabilities/__probe.ts')
    const edges = importEdgesOf(
      probe,
      [
        "import { a } from '@platform/ai/agent/frameworks/dsh/dshInvocationPort'",
        "import type { B } from '../frameworks/dsh/dshInvocationPort'",
        "export { c } from '../frameworks/dsh/dshAskBot'",
        "const d = require('../frameworks/dsh/dshProcessAccess')",
        "const e = import('../frameworks/dsh/dshPostGenerationRunner')",
        "// import { f } from '../frameworks/dsh/dshWakeBot'",
        "const path = 'platform/ai/agent/frameworks/dsh/dshMenu.ts'",
        "import { platform } from 'node:path'"
      ].join('\n')
    )
    expect(edges.filter(pointsIntoFrameworks).map((edge) => edge.specifier)).toEqual([
      '@platform/ai/agent/frameworks/dsh/dshInvocationPort',
      '../frameworks/dsh/dshInvocationPort',
      '../frameworks/dsh/dshAskBot',
      '../frameworks/dsh/dshProcessAccess',
      '../frameworks/dsh/dshPostGenerationRunner'
    ])
  })

  it('has no direct framework import outside the frozen baseline', () => {
    const allowed = new Set(loadBaseline())
    const additions = frameworkImportEdges()
      .filter((edge) => !allowed.has(edge.key))
      .map((edge) => `${edge.key.split(' -> ')[0]}:${edge.line} -> ${edge.key.split(' -> ')[1]}`)
    expect(additions).toEqual([])
  })

  it('keeps the baseline shrinking: an entry that is gone must be deleted', () => {
    const present = new Set(frameworkImportEdges().map((edge) => edge.key))
    expect(loadBaseline().filter((key) => !present.has(key))).toEqual([])
  })

  it('keeps the baseline free of duplicate entries', () => {
    const entries = loadBaseline()
    expect(new Set(entries).size).toBe(entries.length)
  })
})
