import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * derivatives 两个公开入口的纯度守卫（设计 §11.3.4 / G12）：
 * - `index.ts` 只导运行时：不许 `.tsx`/CSS/react/antd，也不许转出 `./ui`；
 * - `ui/index.ts` 的传递依赖里不许出现 node-only 模块；
 * - 包内文件不许绕回自己的 `ui` 入口（入口自引用环会在审查里被挡）。
 */
const PACKAGE_ROOT = import.meta.dirname
const RUNTIME_ENTRY = join(PACKAGE_ROOT, 'index.ts')
const RENDERER_ENTRY = join(PACKAGE_ROOT, 'ui', 'index.ts')

const FORBIDDEN_IN_RUNTIME: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /from\s+['"][^'"]*\.tsx['"]/u, label: '引用了 .tsx' },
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

function tsFilesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { tsFilesUnder(full, out); continue }
    if (/\.(?:ts|tsx)$/u.test(entry.name)) out.push(full)
  }
  return out
}

describe('derivatives 的两个入口', () => {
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

describe('包内文件不许绕回自己的渲染层入口', () => {
  it('除 `ui/index.ts` 之外，没有任何包内文件 import @capabilities/derivatives/ui', () => {
    const offenders: string[] = []
    for (const file of tsFilesUnder(PACKAGE_ROOT)) {
      if (file === RENDERER_ENTRY || file === join(PACKAGE_ROOT, 'entry.test.ts')) continue
      // 测试文件按公开渲染入口引用本包（与 market-watch 等能力包同形）；守卫管生产源码，
      // 避免源码经 barrel 形成环。`.test.*` 不在生产依赖图里。
      if (/\.test\.(?:ts|tsx)$/u.test(file)) continue
      const source = readFileSync(file, 'utf8')
      if (/(?:from\s+|import\s*\(\s*)['"]@capabilities\/derivatives\/ui/u.test(source)) {
        offenders.push(file.replace(`${PACKAGE_ROOT}/`, ''))
      }
    }
    expect(offenders, `这些文件绕回自己的 ui 入口：${offenders.join(', ')}`).toEqual([])
  })
})
