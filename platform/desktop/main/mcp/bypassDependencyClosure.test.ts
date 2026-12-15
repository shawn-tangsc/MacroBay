import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 「本地 agent 退役」的**机器判据**：新 agent（DSH 旁路）用到的东西一律不许删。
 *
 * 人记的清单会过时。这里从三个真实入口做递归 import 闭包，得到「新 agent 依赖闭包」；
 * 删任何文件前先用 `assertDeletable` 判一次，命中就抛，并指名**是谁 import 了它**（文件:行）。
 *
 * 三个入口（缺一个都会漏）：
 *   platform/desktop/main/mcp/**                     MCP 服务端与工具表
 *   platform/ai/agent/frameworks/dsh/**             旁路主进程那一整块（2026-12-16 搬入框架层）
 *   platform/desktop/main/composition/bypassEmbed.ts 装配点（它 import main/mcp 与 providers 读侧）
 */

const ROOT = resolve(__dirname, '../../../..')
const ROOTS = [
  'platform/desktop/main/mcp',
  'platform/ai/agent/frameworks/dsh',
  'platform/desktop/main/composition/bypassEmbed.ts'
]

const IMPORT_PATTERNS = [
  /(?:from|import)\s+['"]([^'"]+)['"]/gu,
  /import\s*\(\s*['"]([^'"]+)['"]\s*\)/gu,
  /require\s*\(\s*['"]([^'"]+)['"]\s*\)/gu
]

type Edge = { from: string; to: string; line: number }

function stripComments(source: string): string {
  // 注释里提到一个路径不等于依赖它（pre-commit-callers 踩过：注释会把无关文件拖进闭包）。
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/(^|[^:])\/\/.*$/gmu, '$1')
}

function resolveSpecifier(fromFile: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith('.')) base = resolve(dirname(resolve(ROOT, fromFile)), specifier)
  else if (specifier.startsWith('@platform/')) base = resolve(ROOT, 'platform', specifier.slice('@platform/'.length))
  else if (specifier.startsWith('@products/')) base = resolve(ROOT, 'products', specifier.slice('@products/'.length))
  else return null

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    resolve(base, 'index.ts'),
    resolve(base, 'index.tsx')
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      /**
       * 统一归一成 `/`（2026-12-15 Windows CI）：`resolve()` 在 Windows 上给的是反斜杠，
       * 原来直接 `slice(ROOT.length + 1)` 会得到 `platform\mcp\server\x.ts`——`isOurs()` 判它不以
       * `platform/` 开头，整条边被丢掉，闭包只剩 3 个目录、断言全红且看不出为什么。
       * 闭包里的键与断言/展示一律用正斜杠，跟仓里其它路径判据一致。
       */
      return candidate.startsWith(ROOT) ? candidate.slice(ROOT.length + 1).split(sep).join('/') : null
    }
  }
  return null
}

function isOurs(path: string): boolean {
  const ours = path.startsWith('platform/') || path.startsWith('products/')
  return ours && !path.endsWith('.test.ts') && !path.endsWith('.test.tsx')
}

function listFiles(relativeDir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(resolve(ROOT, relativeDir))) {
    const child = `${relativeDir}/${name}`
    const absolute = resolve(ROOT, child)
    if (statSync(absolute).isDirectory()) out.push(...listFiles(child))
    else if (/\.(ts|tsx|mts)$/u.test(name)) out.push(child)
  }
  return out
}

function walkFromRoots(): { files: Set<string>; edges: Edge[] } {
  const files = new Set<string>()
  const edges: Edge[] = []
  const queue: string[] = []

  for (const root of ROOTS) {
    const absolute = resolve(ROOT, root)
    if (!existsSync(absolute)) continue
    if (statSync(absolute).isDirectory()) queue.push(...listFiles(root))
    else queue.push(root)
  }

  while (queue.length > 0) {
    const current = queue.pop()!
    if (files.has(current) || !isOurs(current)) continue
    files.add(current)
    const source = stripComments(readFileSync(resolve(ROOT, current), 'utf8'))
    for (const pattern of IMPORT_PATTERNS) {
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(source)) !== null) {
        const target = resolveSpecifier(current, match[1]!)
        if (target === null || !isOurs(target)) continue
        edges.push({ from: current, to: target, line: source.slice(0, match.index).split('\n').length })
        if (!files.has(target)) queue.push(target)
      }
    }
  }
  return { files, edges }
}

const closure = walkFromRoots()

/** 待删清单里出现闭包成员 → 抛，并指名 import 来源。 */
export function assertDeletable(candidates: readonly string[]): void {
  const hits = candidates
    .map((candidate) => candidate.replace(/\/+$/u, ''))
    .flatMap((candidate) =>
      [...closure.files].filter((file) => file === candidate || file.startsWith(`${candidate}/`))
    )
  if (hits.length === 0) return
  const details = hits.slice(0, 10).map((file) => {
    const edge = closure.edges.find((item) => item.to === file)
    return edge === undefined ? file : `${file} ← ${edge.from}:${edge.line}`
  })
  throw new Error(`不许删：被新 agent 依赖\n${details.join('\n')}`)
}

describe('新 agent 依赖闭包（删本地 agent 之前必须过这一关）', () => {
  it('三个入口都在', () => {
    for (const root of ROOTS) expect(existsSync(resolve(ROOT, root)), root).toBe(true)
  })

  it('闭包里有 MCP 服务端、工具表生成、产品工具契约与旁路凭证读侧', () => {
    for (const required of [
      'platform/mcp/server/mcpHttpServer.ts',
      'platform/mcp/server/mcpServerTypes.ts',
      'platform/desktop/main/mcp/productMcpTools.ts',
      'platform/desktop/main/mcp/intelligenceMcpServer.ts',
      'platform/ai/agent-platform/productTools/productAgentToolSchemas.ts',
      'platform/ai/agent-platform/productTools/productAgentToolBootstrapContracts.ts',
      'platform/ai/agent/frameworks/dsh/bypassEmbedCredential.ts'
    ]) {
      expect(closure.files.has(required), `闭包里缺 ${required}`).toBe(true)
    }
  })

  it('删闭包内的文件会被拒，并指出是谁 import 了它', () => {
    // 只钉「拒了」+「点名了导入方」：具体点名哪个文件随接线搬家而变（2026-12-10 把旁路 MCP
    // 装配从 bypassEmbed.ts 抽到 bypassMcpToolsProvider.ts 之后，第一条命中就换了）。
    // 钉死某个文件名会让这条守卫变成「文件放哪儿」的断言，而不是「删不得」的断言。
    expect(() => assertDeletable(['platform/ai/agent-platform/productTools/productAgentToolSchemas.ts']))
      .toThrowError(/不许删：被新 agent 依赖[\s\S]*←\s*platform\/.*\.ts:/u)
  })

  it('按目录归并的清单（供人核对）', () => {
    const byDir = new Map<string, number>()
    for (const file of closure.files) {
      const dir = dirname(file)
      byDir.set(dir, (byDir.get(dir) ?? 0) + 1)
    }
    const summary = [...byDir.entries()].sort((left, right) => right[1] - left[1])
    expect(summary.length).toBeGreaterThan(10)
    console.log(`[bypass-closure] files=${closure.files.size} edges=${closure.edges.length}`)
    for (const [dir, count] of summary) console.log(`[bypass-closure] ${String(count).padStart(4)}  ${dir}`)
  })
})
