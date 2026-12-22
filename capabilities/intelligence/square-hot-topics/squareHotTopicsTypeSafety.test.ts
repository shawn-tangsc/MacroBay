import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * `as never` / `as any` 在这条链上必须为零（2026-12-06 事故）。
 *
 * 事故本身：`setSchedule({...} as never)` 把入参类型关掉，`audience: 'system'`（平台只收
 * `'user' | 'internal'`）在编辑期、在用例里全绿，上线才发现任务一次都没注册过。
 *
 * 守卫断在**使用处**，并且：
 * - **注释先剥掉**再匹配：注释里提到「不许写 as never」不构成断言（第一版没剥，把自己和别人的
 *   说明文字判红了——守卫误报一次就会被关掉）；
 * - **只豁免本文件**：它必须提到这两个词，才写得成这条判据。其余文件（含测试）一个不漏——
 *   测试里同样会把形状漂移藏住。
 */
const DIRECTORY = import.meta.dirname
const SELF = basename(new URL(import.meta.url).pathname)
const FORBIDDEN = new RegExp(`\\bas\\s+(?:never|any)\\b`, 'u')

/** 去掉行注释与块注释（保留行号，报错时能指到原文那一行）。 */
function stripComments(source: string): string[] {
  const withoutBlocks = source.replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ''))
  return withoutBlocks.split('\n').map((line) => {
    const marker = line.indexOf('//')
    return marker === -1 ? line : line.slice(0, marker)
  })
}

describe('square-hot-topics: no type assertions that switch off the shape', () => {
  it('actually scans this directory instead of an empty/old path', () => {
    // 空转守卫比没有守卫更糟：2026-12-19 这批文件从 products/ 搬进能力包时，DIRECTORY
    // 还指着旧目录，用例照常绿但什么都没扫。扫描根跟着文件走（`import.meta.dirname`），
    // 并且这里钉一个下限——目录里 .ts 少于 20 个就红，谁再搬目录忘了改会当场暴露。
    const scanned = readdirSync(DIRECTORY).filter(
      (name) => name.endsWith('.ts') && statSync(join(DIRECTORY, name)).isFile()
    )
    expect(scanned.length).toBeGreaterThanOrEqual(20)
  })

  it('never writes as never / as any outside comments', () => {
    const offenders: string[] = []
    for (const name of readdirSync(DIRECTORY)) {
      if (!name.endsWith('.ts') || name === SELF) continue
      if (!statSync(join(DIRECTORY, name)).isFile()) continue
      const lines = stripComments(readFileSync(join(DIRECTORY, name), 'utf8'))
      lines.forEach((line, index) => {
        if (FORBIDDEN.test(line)) offenders.push(`${name}:${index + 1}: ${line.trim()}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it('sees through a comment but still catches a real assertion', () => {
    // 自检：证明这条守卫不是空转——注释里的字样不算，真断言一定被它抓到。
    expect(stripComments('// 不许写 as never\nconst a = 1')).toEqual(['', 'const a = 1'])
    expect(stripComments('/* as any */\nconst b = 2')).toEqual(['', 'const b = 2'])
    expect(stripComments('const c = value as never').some((line) => FORBIDDEN.test(line))).toBe(true)
  })
})
