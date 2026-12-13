import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 「每日上限」整条退役（用户 2026-12-13）：平台侧已没有产出方（`daily-limit-reached` 不再产生），
 * 桌面这一半的文案、状态与分支同笔删掉。这条守卫扫 desktop 全目录，防止它被加回来。
 */
const ROOT = join(__dirname, '..', '..')
const RETIRED = /daily-limit|dailyLimit/u

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist') continue
      sourceFiles(path, out)
      continue
    }
    if (/\.(ts|tsx)$/u.test(entry)) out.push(path)
  }
  return out
}

describe('daily limit 已退役', () => {
  it('desktop 全目录没有 daily-limit 码与 dailyLimit 文案位', () => {
    const offenders = sourceFiles(ROOT)
      .filter((path) => !path.endsWith('dailyLimitRetired.test.ts'))
      .filter((path) => RETIRED.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })
})
