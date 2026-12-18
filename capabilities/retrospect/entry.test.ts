import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * retrospect 运行时入口的纯度守卫（设计 §11.3.4 / G12，占位期版）。
 *
 * 本包此刻没有渲染层入口（空态卡片等界面设计给形态、用户点头后再做），所以只钉两件事：
 * ① `index.ts` 是纯运行时：不碰 `.tsx`/CSS/react/antd，也不 import 产品代码；
 * ② 包根不长出**第二个** `.ts` 入口——多一个入口就是多一条别人可以深引的路（G3 的破口）。
 *
 * 判据写成纯函数并在本文件里先跑一次红：只断言「今天的文件干净」等于没有守卫，
 * 明天谁把一张卡片塞进入口，这条用例照旧是绿的。
 */
const PACKAGE_ROOT = import.meta.dirname
const RUNTIME_ENTRY = join(PACKAGE_ROOT, 'index.ts')

const FORBIDDEN_IN_RUNTIME: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /from\s+['"][^'"]*\.tsx['"]/u, label: '引用了 .tsx' },
  { pattern: /from\s+['"][^'"]*\.css['"]/u, label: '引用了 .css' },
  { pattern: /from\s+['"]react['"]/u, label: '引用了 react' },
  { pattern: /from\s+['"]antd['"]/u, label: '引用了 antd' },
  { pattern: /from\s+['"][^'"]*products\//u, label: 'import 了产品代码' }
]

/** 入口源码里的问题；空数组即干净。 */
export function runtimeEntryProblems(source: string): readonly string[] {
  return FORBIDDEN_IN_RUNTIME.filter((rule) => rule.pattern.test(source)).map((rule) => rule.label)
}

/** 包根允许出现的 `.ts`：入口、声明、守卫（`.test.ts` 一律允许）。 */
const ALLOWED_ROOT_FILES = new Set(['index.ts', 'capability.manifest.ts'])

/** 包根多出来的 `.ts`（潜在的第二入口）。 */
export function unexpectedRootEntries(names: readonly string[]): readonly string[] {
  return names
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && !ALLOWED_ROOT_FILES.has(name))
    .sort()
}

describe('retrospect 运行时入口的两个判据先跑红', () => {
  it('红：入口引用 .tsx / 产品代码时判据要报出来', () => {
    expect(runtimeEntryProblems("export { ReplayCard } from './ReplayCard.tsx'")).toEqual(['引用了 .tsx'])
    expect(runtimeEntryProblems("import { x } from '../../../products/market-intelligence/contracts/x'"))
      .toEqual(['import 了产品代码'])
    expect(runtimeEntryProblems("import { Button } from 'antd'")).toEqual(['引用了 antd'])
  })

  it('红：包根多一个 .ts 要报出来（第二入口），.test.ts 不算', () => {
    expect(unexpectedRootEntries(['index.ts', 'capability.manifest.ts', 'replayService.ts', 'entry.test.ts']))
      .toEqual(['replayService.ts'])
  })
})

describe('retrospect 的公开入口（仓库真实状态）', () => {
  it('index.ts 不碰 .tsx / CSS / react / antd / 产品代码', () => {
    expect(runtimeEntryProblems(readFileSync(RUNTIME_ENTRY, 'utf8'))).toEqual([])
  })

  it('包根只有一个运行时入口', () => {
    const names = readdirSync(PACKAGE_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
    expect(unexpectedRootEntries(names)).toEqual([])
  })
})
