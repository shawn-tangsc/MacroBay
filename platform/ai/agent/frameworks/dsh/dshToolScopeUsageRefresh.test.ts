import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { TOOL_SCOPE_BLOCK_BEGIN } from './dshPatchWriter.ts'
import { readToolScopeUsageCache } from './dshToolScopeUsageCache.ts'
import {
  resetToolScopeUsageRefreshGateForTest,
  runToolScopeUsageRefresh,
  startToolScopeUsageRefresh
} from './dshToolScopeUsageRefresh.ts'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  resetToolScopeUsageRefreshGateForTest()
})

const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), 'mb-tool-scope-refresh-'))
  tempDirs.push(root)
  const dshHome = join(root, 'dsh-home')
  mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
  return { root, dshHome, profileDir: join(dshHome, 'profiles', 'web') }
}

const fakeWorker = () => {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  let terminated = false
  const worker = {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
    },
    terminate: () => { terminated = true }
  }
  return {
    worker,
    emit: (event: string, ...args: unknown[]) => {
      for (const listener of listeners.get(event) ?? []) listener(...args)
    },
    get terminated() { return terminated }
  }
}

describe('剪固定前缀：用量扫描出主进程（阻断 2 修订）', () => {
  it('后台 worker 成功 → 写缓存，返回文件/角色数', async () => {
    const f = fixture()
    const fake = fakeWorker()
    const pending = runToolScopeUsageRefresh({
      dshHome: f.dshHome, root: f.root, now: 1_000, timeoutMs: 1000,
      spawn: () => fake.worker
    })
    fake.emit('message', { ok: true, result: {
      ok: true, usage: { 'zodiac-snake': ['bash'], 'chief': ['delegate_work'] },
      files: 3, mappedSessions: 2, unreadable: 0
    } })
    const result = await pending
    expect(result).toEqual({ ok: true, files: 3, mapped: 2, roles: 2 })
    const cached = readToolScopeUsageCache(join(f.profileDir, 'macrobay-tool-scope-usage.json'))
    expect(cached?.scannedAt).toBe(1_000)
    expect(cached?.usage['zodiac-snake']).toEqual(['bash'])
  })

  it('worker 报错 / 扫描失败 → ok:false 带 reason，不抛、不写新缓存', async () => {
    const f = fixture()
    const first = fakeWorker()
    const p1 = runToolScopeUsageRefresh({ dshHome: f.dshHome, root: f.root, spawn: () => first.worker, timeoutMs: 1000 })
    first.emit('error', new Error('boom'))
    expect((await p1).ok).toBe(false)
    expect((await p1).reason).toContain('worker-error')

    const second = fakeWorker()
    const p2 = runToolScopeUsageRefresh({ dshHome: f.dshHome, root: f.root, spawn: () => second.worker, timeoutMs: 1000 })
    second.emit('message', { ok: true, result: { ok: false, reason: 'state-unavailable', usage: {}, files: 0, mappedSessions: 0, unreadable: 0 } })
    const failed = await p2
    expect(failed.ok).toBe(false)
    expect(failed.reason).toContain('state-unavailable')
    expect(readToolScopeUsageCache(join(f.profileDir, 'macrobay-tool-scope-usage.json'))).toBeUndefined()
  })

  it('worker 超时 → terminate 并返回 timeout，调用方不被挂住', async () => {
    const f = fixture()
    const fake = fakeWorker()
    const started = Date.now()
    const result = await runToolScopeUsageRefresh({
      dshHome: f.dshHome, root: f.root, timeoutMs: 15, spawn: () => fake.worker
    })
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('usage-refresh-timeout')
    expect(fake.terminated).toBe(true)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('每进程只起一次；scope 未就绪（无 policy/patch 块）不 worker', async () => {
    const f = fixture()
    let spawned = 0
    const skip = await startToolScopeUsageRefresh({
      dshHome: f.dshHome, root: f.root, spawn: () => { spawned += 1; return fakeWorker().worker }
    })
    expect(skip.skipped).toBe(true)
    expect(skip.reason).toBe('scope-not-ready')
    expect(spawned).toBe(0)
    // scope 就绪后第一次会起；第二次同进程跳过。
    writeFileSync(join(f.profileDir, 'macrobay-tool-scope.json'), '{"roles":{}}')
    writeFileSync(join(f.profileDir, 'cordis.patch.yml'), `${TOOL_SCOPE_BLOCK_BEGIN}\n- insert: []\n`)
    const fake = fakeWorker()
    const first = startToolScopeUsageRefresh({
      dshHome: f.dshHome, root: f.root, now: 1, spawn: () => { spawned += 1; return fake.worker }
    })
    expect(spawned).toBe(1)
    const again = await startToolScopeUsageRefresh({ dshHome: f.dshHome, root: f.root, spawn: () => { spawned += 1; return fakeWorker().worker } })
    expect(again.reason).toBe('already-started')
    expect(spawned).toBe(1)
    fake.emit('message', { ok: true, result: { ok: true, usage: {}, files: 0, mappedSessions: 0, unreadable: 0 } })
    await first
  })
})
