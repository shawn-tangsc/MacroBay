import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 三档契约整份退役（用户 2026-12-13）：推送判据改为量级（`NEWS_GATE_THRESHOLDS`），
 * `tierOf` / `meetsTierThreshold` / `isAlertWorthy` 与默认门槛已无消费者，契约文件随测试一起删。
 *
 * 范围与判据：
 * - 扫整个情报产品目录，**排除 `macro-calendar`**——那里另有一个同名但不是三档的 `tierOf`；
 * - **只看代码**：整行注释（`//`、`*`、`/*`）不算命中——历史说明里提到旧名字不构成消费者，
 *   但代码里任何一处引用都会红。
 */
const ROOT = join(process.cwd(), 'products', 'market-intelligence')
const RETIRED = /newsSentimentTiers|NewsSentimentTier|DEFAULT_NEWS_PUSH_THRESHOLD|meetsTierThreshold|isAlertWorthy/u

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === 'macro-calendar') continue
      sourceFiles(path, out)
      continue
    }
    if (/\.(ts|tsx)$/u.test(entry)) out.push(path)
  }
  return out
}

function codeOnly(source: string): string {
  return source
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim()
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*')
    })
    .join('\n')
}

describe('三档契约已退役', () => {
  it('情报产品目录的代码里没有三档契约的标识', () => {
    const offenders = sourceFiles(ROOT)
      .filter((path) => !path.endsWith('newsSentimentTiersRetired.test.ts'))
      .filter((path) => RETIRED.test(codeOnly(readFileSync(path, 'utf8'))))
      .map((path) => path.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })
})
