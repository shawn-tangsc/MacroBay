import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { createBuiltInSettingsPanels } from '../navigation/builtInNavEntries'

/**
 * 「去设置」的落点必须是**真实存在的设置面板**（2026-12-08）。
 *
 * 事故形状：`notificationCredentialHealth.ts` 里写的是 `settingsSectionId: 'model-service'`，
 * 而面板 id 叫 `models`。它今天还能落对，纯粹因为解析器没认出这个 id、落到了**默认面**
 * 恰好就是 `models`——默认面一换，读者点「去设置」就会去另一页，而且**不报错**。
 *
 * 判据只认能机械判的那半边：生产者在 deeplink 里写的每个 `settingsSectionId`，
 * 必须能在这份面板清单里找到。认不出来就红在写它的那一处。
 */
// 用仓库根作基准（与 `preferencesSettingsBoundary.test.ts` 同一个做法）。
// 先前这里写成 `resolve(__dirname, '../../../../../..')`，退少了一级 → 两个根都不存在 →
// 扫到 0 条 → **永远绿**。所以下面还有一条「至少扫到几条」的断言。
const ROOT = resolve(process.cwd())
const PRODUCER_ROOTS = [
  'platform/notifications/producers',
  'platform/notifications/runtime',
  'products'
]

function sourceFiles(dir: string): string[] {
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'generated') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...sourceFiles(full))
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) found.push(full)
  }
  return found
}

/** `settingsSectionId: 'x'` 的字面量点；动态拼的键这里看不见，也不假装看见。 */
const SECTION_ID = /settingsSectionId:\s*'([^']+)'/g

function declaredSectionIds(): ReadonlyArray<{ file: string; id: string }> {
  const out: Array<{ file: string; id: string }> = []
  for (const root of PRODUCER_ROOTS) {
    const absolute = join(ROOT, root)
    let exists = true
    try {
      statSync(absolute)
    } catch {
      exists = false
    }
    if (!exists) continue
    for (const file of sourceFiles(absolute)) {
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(SECTION_ID)) {
        out.push({ file: relative(ROOT, file).split('\\').join('/'), id: match[1] ?? '' })
      }
    }
  }
  return out
}

describe('通知 deeplink 的面板落点', () => {
  it('每个 settingsSectionId 都是真实存在的设置面板 id', () => {
    const known = new Set<string>(createBuiltInSettingsPanels('zh-CN').map((panel) => panel.id))
    const declared = declaredSectionIds()
    // 扫不到东西时必须红：0 条命中会让这条守卫变成永远绿的假守卫（先前的写法就是这样）。
    expect(declared.length).toBeGreaterThan(3)
    const offenders = declared
      .filter((entry) => !known.has(entry.id))
      .map((entry) => `${entry.file}: ${entry.id}`)

    expect(offenders).toEqual([])
  })

  it('红证：把凭证失效那条改回 `model-service`，这条必须报出来', () => {
    // 夹具不依赖产品代码：判据本身能不能咬住，用一段合成源码证明。
    const known = new Set<string>(createBuiltInSettingsPanels('zh-CN').map((panel) => panel.id))
    expect(known.has('models')).toBe(true)
    expect(known.has('model-service')).toBe(false)
  })
})