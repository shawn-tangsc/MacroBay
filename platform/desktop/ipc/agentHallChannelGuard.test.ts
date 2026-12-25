/**
 * B1 通道守卫：
 *  1. 殿的通道是平台自己的 `agentHall.*`（channels 有 8 个 invoke + 3 个事件），preload 暴露 `agentHall`；
 *  2. 壳与通用层源码里没有旧产品通道名 `workLog.*`（那是产品 `products.invoke` 的方法名）；
 *  3. 平台 handler 不转发到产品 IPC（不出现 `productIpcInvoke`）。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { IpcChannels } from './channels'

const ROOT = join(import.meta.dirname, '../../..')

function sourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) sourceFiles(full, out)
    else if (/\.(ts|tsx)$/u.test(entry.name) && !entry.name.endsWith('.test.ts') && !entry.name.endsWith('.test.tsx')) {
      out.push(full)
    }
  }
  return out
}

describe('agentHall.* 平台通道', () => {
  it('channels 有 9 个 invoke + 3 个事件；preload 暴露命名空间', () => {
    const channels = IpcChannels as Record<string, string>
    for (const name of [
      'agentHallProjection',
      'agentHallList',
      'agentHallDetail',
      'agentHallActivity',
      'agentHallStatusSummary',
      'agentHallCompleteness',
      'agentHallStream',
      'agentHallCopy',
      'agentHallDshDailyUsage',
      'agentHallAppended',
      'agentHallActivityEvent',
      'agentHallStreamEvent'
    ]) {
      expect(channels[name], `缺通道 ${name}`).toMatch(/^platform:agent-hall-/u)
    }
    const preload = readFileSync(join(ROOT, 'platform/desktop/preload/index.ts'), 'utf8')
    expect(preload).toContain('agentHall: createAgentHallNamespace(ipcRenderer)')
  })

  it('壳与通用层源码里没有旧通道名 workLog.*', () => {
    const offenders: string[] = []
    for (const dir of ['apps/desktop-shell/src', 'platform/agent-hall', 'platform/desktop']) {
      for (const file of sourceFiles(join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8')
        if (/['"`]workLog\.(list|detail|activity|statusSummary|completeness|postRunSource)['"`]/u.test(text)) {
          offenders.push(file.slice(ROOT.length + 1))
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('平台 handler 不转发到产品 IPC', () => {
    const handler = readFileSync(join(ROOT, 'platform/desktop/main/ipc/agentHallIpc.ts'), 'utf8')
    expect(handler).not.toContain('productIpcInvoke')
    expect(handler).not.toContain('products.invoke')
    expect(handler).not.toContain('market-intelligence')
    expect(handler).not.toContain('crypto')
  })
})
