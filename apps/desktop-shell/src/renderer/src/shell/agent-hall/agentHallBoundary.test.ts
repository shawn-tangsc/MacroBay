/**
 * 壳层殿目录（`apps/desktop-shell/src/renderer/src/shell/agent-hall/**`）边界守卫（B2b）：
 * 壳殿代码只认平台契约与注入端口，不认识任何产品：
 *  - 不 import 产品（`products/`、`@products/`）；
 *  - 源码里没有产品词、角色名、产品文案表引用（`workLogActors` 等）。
 * 头像/文案/名册/结论都从端口/投影来，守卫让「顺手 import 一下产品」这种回退立刻红。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { describe, expect, it } from 'vitest'

const HALL_DIR = import.meta.dirname
const REPO_ROOT = join(HALL_DIR, '../../../../../..')

const FORBIDDEN_WORDS = ['生肖', '小道童', '祖师爷', 'zodiac', 'market-intelligence', 'crypto', 'products/', 'workLogActors']
const FORBIDDEN_IMPORTS = ['products/', '@products/']

function sourceFiles(directory: string, out: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    const full = join(directory, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if ((name.endsWith('.ts') || name.endsWith('.tsx')) && !name.includes('.test.')) out.push(full)
  }
  return out
}

const FILES = sourceFiles(HALL_DIR).map((full) => ({ full, text: readFileSync(full, 'utf8') }))
const rel = (full: string): string => relative(REPO_ROOT, full)

describe('shell agent-hall 边界', () => {
  it('扫到了真实源码（空扫描集会让下面的守卫假绿）', () => {
    expect(FILES.length).toBeGreaterThan(0)
  })

  it('不 import 产品代码', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      for (const match of file.text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/gu)) {
        const specifier = match[1] ?? ''
        for (const fragment of FORBIDDEN_IMPORTS) {
          if (specifier.includes(fragment)) offenders.push(`${rel(file.full)} → ${specifier}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('源码里没有产品词、角色名与产品文案表引用', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      for (const word of FORBIDDEN_WORDS) {
        if (file.text.includes(word)) offenders.push(`${rel(file.full)} :: ${word}`)
      }
    }
    expect(offenders).toEqual([])
  })
})
