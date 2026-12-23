import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

function productionFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) productionFiles(path, out)
    else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\.(ts|tsx)$/u.test(entry.name)) out.push(path)
  }
  return out
}

describe('用户数据流出口守卫（B3-3b）', () => {
  it('retrospect 生产代码不裸连 WebSocket / 不引 ws：只经平台 platformWebSocket 注入', () => {
    const root = join(process.cwd(), 'capabilities/retrospect')
    const offenders: string[] = []
    for (const file of productionFiles(root)) {
      const text = readFileSync(file, 'utf8')
      if (/from\s+['"]ws['"]/u.test(text) || /new\s+(?:globalThis\.)?WebSocket\s*\(/u.test(text)) {
        offenders.push(file)
      }
    }
    expect(offenders).toEqual([])
    const manager = readFileSync(join(root, 'application/tradeStreamManager.ts'), 'utf8')
    expect(manager).toContain("from '@platform/network/platformWebSocket'")
    expect(manager).not.toMatch(/new\s+WebSocket\s*\(/u)
  })
})
