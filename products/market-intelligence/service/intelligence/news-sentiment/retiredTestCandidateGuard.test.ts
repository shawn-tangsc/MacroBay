import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 「舆情提醒」测试消息的样例选择器已整份退役（2026-12-13）。
 *
 * 它原来只服务设置页那枚「发一条舆情测试提醒」——那枚按钮、它的事件声明、样例与模板都已删
 * （`5b77fe1eb`、`89a27d70c`）。这条守卫扫生产源码，防止哪天有人把它「顺手恢复」成一个
 * 没有调用方、也没有事件的死模块。
 *
 * 注意：断言里的标识符是**找它用的字面量**，所以 `grep` 时会命中本文件——除本文件外应为零。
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

describe('the retired sentiment test-candidate selector stays deleted', () => {
  it('is named nowhere in production source', () => {
    const retired = ['newsSentimentTestCandidate', 'readSentimentTestCandidate', 'SENTIMENT_TEST_WINDOW_DAYS']
    const roots = ['products', 'platform', 'apps/desktop-shell/src'].map((root) => resolve(process.cwd(), root))
    const offenders = roots.flatMap((root) => sourceFiles(root)).flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      return retired.filter((token) => text.includes(token)).map((token) => `${file} → ${token}`)
    })
    expect(offenders).toEqual([])
  })
})
