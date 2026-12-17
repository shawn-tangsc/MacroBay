/**
 * `beginAgentTask` 的调用点白名单（设计 §9.7.8）：分段句柄**只给长事务任务**，今天只有分析编排一处。
 *
 * 名单外出现即红——一次 `await` 能包住的任务必须用 `runAgentTask`，否则会绕开统一转发、
 * 或者把「写一行」拆到调用方事务外。这里扫源码而不是看行为：误用往往在调用点，行为用例测不到。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../..')

/** 唯一白名单：分析编排（runClaimed 那一段）。 */
const ALLOWED = new Set([join(ROOT, 'products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.ts')])

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(full, out)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full)
  }
  return out
}

describe('beginAgentTask 调用点白名单', () => {
  it('名单外没有 beginAgentTask 调用（只有分析编排一处允许）', () => {
    const offenders: string[] = []
    for (const dir of ['products', 'apps/desktop-shell/src']) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        if (ALLOWED.has(file)) continue
        const text = readFileSync(file, 'utf8')
        if (/beginAgentTask\s*\(/u.test(text)) offenders.push(file.slice(ROOT.length + 1))
      }
    }
    expect(offenders).toEqual([])
  })
})
