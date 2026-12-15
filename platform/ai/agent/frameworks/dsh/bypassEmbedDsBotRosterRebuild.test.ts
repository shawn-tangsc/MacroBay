import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { rebuildRosterConfig, serializeRosterFile } from './bypassEmbedDsBotRosterRebuild.ts'
import { readRosterFile, rosterMapPath } from './bypassEmbedDsBotState.ts'

const PLANS = [
  { id: 'zodiac-rat', name: '子鼠 · 行情观察台' },
  { id: 'zodiac-monkey', name: '申猴 · 情报黑市' },
  { id: 'channel-bot', name: '祖师爷' }
]

const root = (): string => mkdtempSync(join(tmpdir(), 'roster-rebuild-'))

describe('重建角色配置：只重写文件，不删任何东西', () => {
  it('a 半截 JSON → 可解析、内容与代码清单一致、零 delete 请求', async () => {
    const dir = root()
    writeFileSync(rosterMapPath(dir), '{"version":1,"bots":{"zodiac-rat":"sess-1"', 'utf8')
    const calls: string[] = []
    const result = await rebuildRosterConfig({
      root: dir,
      plans: PLANS,
      bots: [
        { id: 'sess-rat', name: '子鼠 · 行情观察台' },
        { id: 'sess-monkey', name: '申猴 · 情报黑市' }
      ],
      log: (event) => calls.push(event)
    })

    expect(result.ok).toBe(true)
    const after = readRosterFile(dir)
    expect(after).not.toBeNull()
    expect(Object.keys(after!.bots).sort()).toEqual(['zodiac-monkey', 'zodiac-rat'])
    expect(after!.bots['zodiac-rat']).toBe('sess-rat')
    // 祖师爷当时没有 bot → 不猜 id，列进 unknownRoles，等下次「缺就补」。
    expect(result.ok && result.unknownRoles).toEqual(['channel-bot'])
    // 这块只写文件：没有任何投递/删改请求（用例里也没有网络桩，真发出去会抛）。
    expect(calls).toContain('roster.rebuild-config')
  })

  it('b 连调两次逐字节相同', async () => {
    const dir = root()
    const input = { root: dir, plans: PLANS, bots: [{ id: 'sess-rat', name: '子鼠 · 行情观察台' }] }
    await rebuildRosterConfig(input)
    const first = readFileSync(rosterMapPath(dir), 'utf8')
    await rebuildRosterConfig(input)
    const second = readFileSync(rosterMapPath(dir), 'utf8')
    expect(second).toBe(first)
  })

  it('c 目录不可写 → 具名 unwritable，且留下的是原来那份坏的（不写半截）', async () => {
    const dir = root()
    const broken = '{"version":1,"bots":'
    writeFileSync(rosterMapPath(dir), broken, 'utf8')
    /**
     * 「写不进去」要在两种平台上都成立，断言一个字不改：
     * - POSIX：收掉目录写权限 → 连临时文件都建不出来（EACCES）；
     * - Windows：`chmod` 对目录不管用（2026-12-15 Windows CI 就是这条红）。改成把**目标文件**
     *   设成只读——重建是「写临时文件再 rename 覆盖」，覆盖只读文件时 Windows 给 EPERM/ EACCES。
     */
    const readOnlyTarget = process.platform === 'win32'
    if (readOnlyTarget) chmodSync(rosterMapPath(dir), 0o400)
    else chmodSync(dir, 0o500)
    try {
      const result = await rebuildRosterConfig({ root: dir, plans: PLANS })
      expect(result.ok).toBe(false)
      expect(result.ok === false && result.failure.kind).toBe('unwritable')
      expect(readFileSync(rosterMapPath(dir), 'utf8')).toBe(broken)
    } finally {
      if (readOnlyTarget) chmodSync(rosterMapPath(dir), 0o600)
      else chmodSync(dir, 0o700)
    }
  })

  it('序列化稳定：键排序、结尾一个换行，两次调用逐字相同', () => {
    const text = serializeRosterFile({ version: 1, bots: { b: '2', a: '1' } })
    expect(text.endsWith('\n')).toBe(true)
    expect(text.indexOf('"a"')).toBeLessThan(text.indexOf('"b"'))
    expect(serializeRosterFile({ version: 1, bots: { b: '2', a: '1' } })).toBe(text)
  })
})
