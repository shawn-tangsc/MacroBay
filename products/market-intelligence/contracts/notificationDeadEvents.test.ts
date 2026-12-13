import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 已退役事件 `market-intelligence.sentiment.alert` 不许复活（用户 2026-12-13：没用的过期功能删干净）。
 *
 * 评分侧强度门槛推送链整条退役后，这个事件就**没有生产者**了：手机上的结论改由申猴判读那条推送负责。
 * 声明、批准行、事件 id 常量、测试消息样例、桌面文案都随它删了；这条守卫扫源码，防止哪天又被
 * 「顺手补一条」加回来——加回一个没有生产者的事件，等于在通知目录里留一条永远不响的死配置。
 */
function sourceFiles(directory: string, out: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(directory, entry)
    const stats = statSync(full)
    if (stats.isDirectory()) {
      sourceFiles(full, out)
      continue
    }
    if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) continue
    if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx')) continue
    out.push(full)
  }
  return out
}

describe('the retired sentiment alert event is gone from the source', () => {
  it('leaves no declaration, approval row, id constant or template registration behind', () => {
    const retired = ['market-intelligence.sentiment.alert', 'sentiment-alert:', 'sentimentAlert:']
    const offenders = sourceFiles(resolve(process.cwd(), 'products/market-intelligence'))
      .flatMap((file) => {
        const text = readFileSync(file, 'utf8')
        return retired.filter((token) => text.includes(token)).map((token) => `${file} → ${token}`)
      })
    expect(offenders).toEqual([])
  })
})
