import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * 契约层不许 import 服务层（2026-12-14 应用一启动就崩）。
 *
 * 事故：`contracts/postGenerationDeliveryFields.ts` 为了拿素材单/大纲的项名与解析，import 了
 * `service/intelligence/askbot/postGenerationTraceFields`；后者又要前者的 `parsedDeliveryFieldsOf`。
 * 打包产物 `out/main/index.js` 里 contracts 先求值，它**模块顶层**（`NESTED_KEYS`）读还没初始化的
 * `MATERIAL_SHEET_NAMES` → `ReferenceError: Cannot access 'MATERIAL_SHEET_NAMES' before initialization`，
 * `App threw an error during load`。单元测试全绿：Vitest 每个文件的模块图与求值时序和打包产物不同，
 * 这条边在测试里走不到那个顺序——所以只能按**结构**挡，不能靠跑用例发现。
 *
 * 判据：`products/**` 下任一 `contracts/` 目录里的源码，不许有**运行期** import / export-from /
 * require / 动态 import 解析到本模块的 `service/` 目录。
 * - `import type` / `export type` 不算：类型在编译期被擦掉，不参与模块求值，造不出这个 TDZ。
 * - `*.test.ts(x)` 不算：用例正是「拿服务真值与契约对齐」的地方，故意允许。
 *
 * BASELINE 是这次修之前就存在的旧边（各线在途，不归本次改动），**只许变短**。它按
 * 「文件 -> 说明符」精确钉住：同一个文件里再加一条别的 service 依赖照样红。
 */
const ROOT = process.cwd()

const BASELINE: readonly string[] = Object.freeze([
  'products/market-intelligence/contracts/analysisFailureReasons.ts -> ../service/intelligence/analysis/analysisFailureDetail',
  'products/market-intelligence/contracts/analysisFailureReasons.ts -> ../service/intelligence/analysis/analysisValidationRules',
  'products/market-intelligence/contracts/etfFlows.ts -> ../service/intelligence/macro-calendar/tradingDayCalendar'
])

/** 事故那一对：契约侧一个字节都不许再指向这个服务文件。 */
const CYCLE_PAIR = Object.freeze({
  contract: 'products/market-intelligence/contracts/postGenerationDeliveryFields.ts',
  service: 'products/market-intelligence/service/intelligence/askbot/postGenerationTraceFields.ts'
})

type ImportEdge = Readonly<{
  /** 相对仓库根，正斜杠。 */
  file: string
  line: number
  specifier: string
  /** 解析后的绝对路径。 */
  target: string
  /** 运行期才会加载模块；`import type` 为 false。 */
  runtime: boolean
}>

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'out', 'dist', 'build', 'coverage', '.git'].includes(name)) continue
    const absolute = join(dir, name)
    if (statSync(absolute).isDirectory()) filesUnder(absolute, out)
    else if (/\.(ts|tsx)$/u.test(name)) out.push(absolute)
  }
  return out
}

/** 一份源码里的 import / export-from / require / 动态 import（AST，不认注释里的提及）。 */
export function importEdgesOf(file: string, source: string): ImportEdge[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const edges: ImportEdge[] = []
  const push = (node: ts.Node, specifier: string, runtime: boolean): void => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
    edges.push({
      file: relative(ROOT, file).split(sep).join('/'),
      line: line + 1,
      specifier,
      target: resolve(dirname(file), specifier),
      runtime
    })
  }
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      const clause = statement.importClause
      push(statement, statement.moduleSpecifier.text, clause === undefined || clause.isTypeOnly !== true)
      continue
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
    ) {
      push(statement, statement.moduleSpecifier.text, statement.isTypeOnly !== true)
      continue
    }
    if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference) &&
      statement.moduleReference.expression !== undefined &&
      ts.isStringLiteralLike(statement.moduleReference.expression)
    ) {
      push(statement, statement.moduleReference.expression.text, true)
    }
  }
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === 'require'
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword
      const argument = node.arguments[0]
      if ((isRequire || isDynamicImport) && argument !== undefined && ts.isStringLiteralLike(argument)) {
        push(node, argument.text, true)
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(sourceFile)
  return edges
}

const isContractFile = (relativePath: string): boolean => relativePath.includes('/contracts/')
const isTestFile = (relativePath: string): boolean => /\.test\.tsx?$/u.test(relativePath)
const pointsIntoService = (target: string): boolean => target.split(sep).join('/').includes('/service/')

/** 运行期「契约 -> 服务」的全部边，按 `文件 -> 说明符` 归一。 */
export function contractsToServiceEdges(): Array<{ key: string; line: number }> {
  const found: Array<{ key: string; line: number }> = []
  for (const file of filesUnder(join(ROOT, 'products'))) {
    const relativePath = relative(ROOT, file).split(sep).join('/')
    if (!isContractFile(relativePath) || isTestFile(relativePath)) continue
    for (const edge of importEdgesOf(file, readFileSync(file, 'utf8'))) {
      if (!edge.runtime || !pointsIntoService(edge.target)) continue
      found.push({ key: `${edge.file} -> ${edge.specifier}`, line: edge.line })
    }
  }
  return found
}

/** 基线之外的新边（基线内的旧边不报，但也不许把一个旧边换成两个新边）。 */
function newEdges(edges: Array<{ key: string; line: number }>): string[] {
  const allowed = new Set(BASELINE)
  return edges
    .filter((edge) => !allowed.has(edge.key))
    .map((edge) => `${edge.key.split(' -> ')[0]}:${edge.line} -> ${edge.key.split(' -> ')[1]}`)
}

describe('契约层不许 import 服务层（模块求值时序）', () => {
  it('recognises a runtime edge, and lets a type-only one through', () => {
    const runtime = importEdgesOf(
      join(ROOT, 'products/demo/contracts/contract.ts'),
      "import { helper } from '../service/helper'"
    )
    expect(runtime.filter((edge) => edge.runtime)).toHaveLength(1)
    expect(pointsIntoService(runtime[0]!.target)).toBe(true)

    const typeOnly = importEdgesOf(
      join(ROOT, 'products/demo/contracts/contract.ts'),
      "import type { Shape } from '../service/helper'\nexport type { Shape } from '../service/helper'"
    )
    expect(typeOnly.filter((edge) => edge.runtime)).toEqual([])

    // 注释里的提及不算（判据是 AST 里的语句，不是文本里出现过）。
    const inComment = importEdgesOf(
      join(ROOT, 'products/demo/contracts/contract.ts'),
      "// 以前这里 import { x } from '../service/helper'\nexport const ok = 1"
    )
    expect(inComment).toEqual([])
  })

  it('has no contract -> service runtime import outside the frozen baseline', () => {
    expect(newEdges(contractsToServiceEdges())).toEqual([])
  })

  it('keeps the baseline shrinking: an entry that is gone must be deleted', () => {
    const present = new Set(contractsToServiceEdges().map((edge) => edge.key))
    expect(BASELINE.filter((key) => !present.has(key))).toEqual([])
  })

  it('the postgen contract never imports back from the service file that imports it', () => {
    const contractFile = join(ROOT, CYCLE_PAIR.contract)
    // 说明符不带扩展名，解析结果也不带；两边都去掉 `.ts` 再比（否则这条永远绿）。
    const withoutExtension = (path: string): string => path.replace(/\.tsx?$/u, '')
    const serviceTarget = withoutExtension(resolve(ROOT, CYCLE_PAIR.service))
    const back = importEdgesOf(contractFile, readFileSync(contractFile, 'utf8'))
      .filter((edge) => withoutExtension(edge.target) === serviceTarget)
      .map((edge) => `${edge.line}: ${edge.specifier}`)
    expect(back).toEqual([])
  })
})
