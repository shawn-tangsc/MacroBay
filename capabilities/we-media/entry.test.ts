import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 两个公开入口的**纯度守卫**（设计 §11.4.5 / G12）。
 *
 * - `index.ts`：主进程与服务用——不许出现 `.tsx` / CSS / react / antd，也不许转出 `./ui`；
 * - `ui/index.ts`：渲染层用——它的**传递依赖**里不许出现 `node:sqlite` 一类的 node-only 模块
 *   （happy-dom 下静态引运行时会打不进 bundle；2026-12-18 W2b 实测过一次）。
 *
 * 扫描按文本走、跟着相对 import 走一层层：这是边界守卫，要一眼看懂，而不是等打包时才炸。
 */
const PACKAGE_ROOT = import.meta.dirname
const RUNTIME_ENTRY = join(PACKAGE_ROOT, 'index.ts')
const RENDERER_ENTRY = join(PACKAGE_ROOT, 'ui', 'index.ts')

const FORBIDDEN_IN_RUNTIME: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /from\s+['"][^'"]*\.tsx['"]/u, label: "引用了 .tsx" },
  { pattern: /from\s+['"][^'"]*\.css['"]/u, label: '引用了 .css' },
  { pattern: /from\s+['"]react['"]/u, label: '引用了 react' },
  { pattern: /from\s+['"]antd['"]/u, label: '引用了 antd' },
  { pattern: /from\s+['"]\.\/ui(?:\/[^'"]*)?['"]/u, label: '转出了 ./ui' }
]

const NODE_ONLY: readonly string[] = ['node:sqlite', '@platform/storage/sqlite', 'node:fs', 'node:path']

function specifiersOf(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  return [...source.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!)
}

/** 跟着相对 import 走，收集所有被触达的模块文件（只走包内相对路径）。 */
function relativeGraphOf(entry: string): string[] {
  const seen = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file) || !existsSync(file)) continue
    seen.add(file)
    for (const specifier of specifiersOf(file)) {
      if (!specifier.startsWith('.')) continue
      const base = join(dirname(file), specifier)
      for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
        if (existsSync(candidate)) {
          queue.push(candidate)
          break
        }
      }
    }
  }
  return [...seen]
}

describe('we-media 的两个入口', () => {
  it('index.ts 不碰 .tsx / CSS / react / antd，也不转出 ui', () => {
    const source = readFileSync(RUNTIME_ENTRY, 'utf8')
    for (const rule of FORBIDDEN_IN_RUNTIME) {
      expect(rule.pattern.test(source), `index.ts ${rule.label}`).toBe(false)
    }
  })

  it('ui/index.ts 的传递依赖里没有 node-only 模块', () => {
    const offenders: string[] = []
    for (const file of relativeGraphOf(RENDERER_ENTRY)) {
      const source = readFileSync(file, 'utf8')
      for (const specifier of specifiersOf(file)) {
        if (NODE_ONLY.some((module) => specifier === module || specifier.startsWith(`${module}/`))) {
          offenders.push(`${file.replace(`${PACKAGE_ROOT}/`, '')} -> ${specifier}`)
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([])
  })

  it('ui/index.ts 不引运行时入口（否则等于把 node-only 拖回渲染层）', () => {
    const source = readFileSync(RENDERER_ENTRY, 'utf8')
    expect(/from\s+['"]\.\.\/index['"]/u.test(source)).toBe(false)
  })
})

/** 包里全部 .ts/.tsx（含用例）；不跟随 import，覆盖不到入口图的文件也查。 */
function tsFilesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { tsFilesUnder(full, out); continue }
    if (/\.(?:ts|tsx)$/u.test(entry.name)) out.push(full)
  }
  return out
}

describe('包内文件不许绕回自己的渲染层入口', () => {
  it('除 `ui/index.ts` 之外，没有任何包内文件 import @capabilities/we-media/ui', () => {
    // 2026-12-18 界面设计复签时抓到的自引用环：index 转出组件、组件又回头从 index 取符号。
    const offenders: string[] = []
    for (const file of tsFilesUnder(PACKAGE_ROOT)) {
      // 入口自身与这条守卫本文件不算（守卫里必然写着要禁的那个说明符）。
      if (file === RENDERER_ENTRY || file === join(PACKAGE_ROOT, 'entry.test.ts')) continue
      const source = readFileSync(file, 'utf8')
      if (source.includes('@capabilities/we-media/ui')) offenders.push(file.replace(`${PACKAGE_ROOT}/`, ''))
    }
    expect(offenders, `这些文件绕回自己的 ui 入口：${offenders.join(', ')}`).toEqual([])
  })
})
