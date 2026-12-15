import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, hostname } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

import { afterEach, describe, expect, it } from 'vitest'

import {
  STALE_AFTER_MS,
  canRelease,
  evaluateLock,
  formatStartedAt,
  heldMessage,
  parseLock,
  releaseLock,
  spawnPlan,
  staleMessage,
  tryAcquire
} from './build-lock.mts'

/**
 * 构建互斥锁的判据。事故形状（2026-12-13 第三次）：两个构建同时写 `out/`，一个把 chunks 目录重建、
 * 另一个正好在里面 mkdir，用户屏幕报 `ENOENT: … mkdir '…/out/main/chunks'`。
 *
 * 这里全部用临时目录里的真锁文件 + 注入的 PID 存活判断，不起任何构建。
 */

const HOST = 'test-host'
const temporary = []
function tempRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'build-lock-'))
  temporary.push(dir)
  return dir
}
afterEach(() => {
  while (temporary.length > 0) rmSync(temporary.pop(), { recursive: true, force: true })
})

function lockPathIn(dir) {
  return join(dir, 'out', '.build-lock')
}

function writeLock(path, record) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, JSON.stringify(record))
}

const STARTED = '2026-12-13T05:41:42.000Z'
const NOW = Date.parse('2026-12-13T05:50:00.000Z')

describe('parsing and judging a lock', () => {
  it('treats a missing or unreadable lock as free', () => {
    expect(parseLock('')).toBeNull()
    expect(parseLock('not json')).toBeNull()
    expect(parseLock('{"pid":"1"}')).toBeNull()
    expect(evaluateLock(null, { now: NOW, host: HOST })).toEqual({ state: 'free' })
  })

  it('holds while the PID is alive and the lock is young', () => {
    const record = { pid: 4242, startedAt: STARTED, host: HOST }
    expect(evaluateLock(record, { now: NOW, host: HOST, pidAlive: () => true })).toEqual({
      state: 'held',
      record
    })
  })

  it('calls a dead PID a stale lock', () => {
    const record = { pid: 4242, startedAt: STARTED, host: HOST }
    expect(evaluateLock(record, { now: NOW, host: HOST, pidAlive: () => false })).toEqual({
      state: 'stale',
      record,
      why: 'dead-pid'
    })
  })

  it('calls a lock older than the limit stale even when the PID still exists', () => {
    const record = { pid: 4242, startedAt: new Date(NOW - STALE_AFTER_MS - 1000).toISOString(), host: HOST }
    expect(evaluateLock(record, { now: NOW, host: HOST, pidAlive: () => true })).toEqual({
      state: 'stale',
      record,
      why: 'expired'
    })
  })

  it('does not probe PIDs on another host, and only ages it out', () => {
    const record = { pid: 4242, startedAt: STARTED, host: 'other-host' }
    expect(evaluateLock(record, { now: NOW, host: HOST, pidAlive: () => false })).toEqual({
      state: 'held',
      record
    })
  })
})

describe('the refusal and the stale notice', () => {
  it('tells you which PID, when it started, and what to do', () => {
    const message = heldMessage({ pid: 12345, startedAt: STARTED, host: HOST })

    expect(message).toContain('另一个构建正在写 out/')
    expect(message).toContain('PID 12345')
    expect(message).toContain(formatStartedAt(STARTED))
    expect(message).toContain('删掉 out/.build-lock 再试')
  })

  it('says why a stale lock was cleared', () => {
    expect(staleMessage({ pid: 7, startedAt: STARTED, host: HOST }, 'dead-pid')).toContain('进程已不存在')
    expect(staleMessage({ pid: 7, startedAt: STARTED, host: HOST }, 'expired')).toContain('30 分钟')
  })
})

describe('acquiring and releasing the real lock file', () => {
  it('acquires when there is no lock', () => {
    const dir = tempRoot()
    const result = tryAcquire({ lockPath: lockPathIn(dir), pid: 100, host: HOST, now: NOW })
    expect(result.ok).toBe(true)
    expect(JSON.parse(readFileSync(lockPathIn(dir), 'utf8'))).toEqual({
      pid: 100,
      startedAt: new Date(NOW).toISOString(),
      host: HOST
    })
  })

  it('refuses while a live lock exists, and names its PID and start time', () => {
    const dir = tempRoot()
    writeLock(lockPathIn(dir), { pid: 12345, startedAt: STARTED, host: HOST })

    const result = tryAcquire({
      lockPath: lockPathIn(dir),
      pid: 999,
      host: HOST,
      now: NOW,
      pidAlive: () => true
    })

    expect(result.ok).toBe(false)
    expect(result.message).toContain('PID 12345')
    expect(result.message).toContain(formatStartedAt(STARTED))
    // 被拒时绝不能覆盖别人的锁。
    expect(JSON.parse(readFileSync(lockPathIn(dir), 'utf8')).pid).toBe(12345)
  })

  it('clears a lock whose PID is gone and takes the lock', () => {
    const dir = tempRoot()
    writeLock(lockPathIn(dir), { pid: 424242, startedAt: STARTED, host: HOST })

    const result = tryAcquire({ lockPath: lockPathIn(dir), pid: 999, host: HOST, now: NOW, pidAlive: () => false })

    expect(result.ok).toBe(true)
    expect(result.clearedStale).toEqual({ pid: 424242, startedAt: STARTED, host: HOST })
    expect(result.why).toBe('dead-pid')
    expect(JSON.parse(readFileSync(lockPathIn(dir), 'utf8')).pid).toBe(999)
  })

  it('clears a lock older than the limit and takes the lock', () => {
    const dir = tempRoot()
    const old = new Date(NOW - STALE_AFTER_MS - 60_000).toISOString()
    writeLock(lockPathIn(dir), { pid: 424242, startedAt: old, host: HOST })

    const result = tryAcquire({ lockPath: lockPathIn(dir), pid: 999, host: HOST, now: NOW, pidAlive: () => true })

    expect(result.ok).toBe(true)
    expect(result.why).toBe('expired')
  })

  it('only releases a lock that belongs to this PID', () => {
    const dir = tempRoot()
    writeLock(lockPathIn(dir), { pid: 12345, startedAt: STARTED, host: HOST })

    expect(canRelease({ pid: 12345, startedAt: STARTED, host: HOST }, 999)).toBe(false)
    expect(releaseLock({ lockPath: lockPathIn(dir), pid: 999 })).toBe(false)
    expect(JSON.parse(readFileSync(lockPathIn(dir), 'utf8')).pid).toBe(12345)

    expect(releaseLock({ lockPath: lockPathIn(dir), pid: 12345 })).toBe(true)
    expect(() => readFileSync(lockPathIn(dir, 'utf8'))).toThrow()
  })
})

describe('the entries really take the lock', () => {
  const repo = process.cwd()
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))

  it('wraps the build command in the lock', () => {
    expect(pkg.scripts.build).toContain('node scripts/build-lock.mts -- ')
    expect(pkg.scripts.build).toContain('pnpm --filter @macrobay/desktop-shell build')
    // 「应用正在运行」与「另一个构建在跑」是两道独立的闸，顺序固定。
    expect(pkg.scripts.build.indexOf('check-no-running-app')).toBeLessThan(
      pkg.scripts.build.indexOf('build-lock.mts')
    )
  })

  it('takes the lock inside the dev process, where it is held for the session', () => {
    expect(pkg.scripts.dev).toBe('node scripts/run-electron-vite.mjs dev')
    const devEntry = readFileSync(join(repo, 'scripts', 'run-electron-vite.mjs'), 'utf8')
    expect(devEntry).toContain("from './build-lock.mts'")
    expect(devEntry).toContain('tryAcquire({ lockPath })')
    expect(devEntry).toContain('releaseLock({ lockPath })')
  })
})

describe('the CLI refuses end to end', () => {
  const cli = join(process.cwd(), 'scripts', 'build-lock.mts')
  const fakeBuild = ['--', process.execPath, '-e', 'process.exit(0)']

  it('exits non-zero and prints the message when another build holds the lock', () => {
    const dir = tempRoot()
    /**
     * 「另一个构建正在写 out/」必须是**真锁**：同一台主机、进程还活着、没有超过 30 分钟的陈旧期。
     * 以前这里写死 `host:'test-host'` + `pid:12345` + 一个固定时刻，2026-12-15 加了残留锁清理之后，
     * 那条被正确判成「残留锁」→ 清掉 → 放行，于是这条用例红在「期望 1 实得 0」。
     * 三方都要真：`hostname()` 是 CLI 那侧比较的同一台主机，`process.pid` 是活着的进程，起始时刻是刚刚。
     */
    writeLock(join(dir, 'out', '.build-lock'), {
      pid: process.pid,
      startedAt: new Date().toISOString(),
      host: hostname()
    })

    const result = spawnSync(process.execPath, [cli, ...fakeBuild], { cwd: dir, encoding: 'utf8' })

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('另一个构建正在写 out/')
    expect(result.stderr).toContain(`PID ${process.pid}`)
  })

  it('clears a stale lock left by a dead process and runs the command', () => {
    const dir = tempRoot()
    // 对照面：同主机、进程已不在 → 判残留、清掉、照常跑。两半合起来才说明「挡的是活锁，不是所有锁」。
    writeLock(join(dir, 'out', '.build-lock'), {
      pid: 12345,
      startedAt: new Date().toISOString(),
      host: hostname()
    })

    const result = spawnSync(process.execPath, [cli, ...fakeBuild], { cwd: dir, encoding: 'utf8' })

    expect(result.status).toBe(0)
    // 残留锁那句走 `console.log`（它是「清掉了什么」的说明，不是错误），所以两路都拼起来看。
    expect(`${result.stdout ?? ''}${result.stderr ?? ''}`).toContain('清掉了一个残留锁')
  })

  it('runs the command and releases the lock when free', () => {
    const dir = tempRoot()

    const result = spawnSync(process.execPath, [cli, ...fakeBuild], { cwd: dir, encoding: 'utf8' })

    expect(result.status).toBe(0)
    expect(() => readFileSync(join(dir, 'out', '.build-lock'), 'utf8')).toThrow()
  })

  it('runs without a lock only when SKIP_BUILD_LOCK=1 says so, and says it out loud', () => {
    const dir = tempRoot()
    writeLock(join(dir, 'out', '.build-lock'), { pid: 12345, startedAt: STARTED, host: 'test-host' })

    const result = spawnSync(process.execPath, [cli, ...fakeBuild], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, SKIP_BUILD_LOCK: '1' }
    })

    expect(result.status).toBe(0)
    expect(result.stdout).toContain('已跳过构建锁')
  })
})

describe('child process plan across platforms', () => {
  it('uses a shell only on win32, where pnpm is a .cmd, and keeps the arguments as literals', () => {
    const command = ['pnpm', '--filter', '@macrobay/desktop-shell', 'build']

    expect(spawnPlan(command, 'win32')).toEqual({
      file: 'pnpm',
      args: ['--filter', '@macrobay/desktop-shell', 'build'],
      shell: true
    })
    // POSIX unchanged: no shell, same argv.
    expect(spawnPlan(command, 'darwin')).toEqual({
      file: 'pnpm',
      args: ['--filter', '@macrobay/desktop-shell', 'build'],
      shell: false
    })
    expect(spawnPlan(command, 'linux').shell).toBe(false)
  })
})
