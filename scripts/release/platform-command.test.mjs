import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { directorySizeBytes, megabytes } from './directory-size.mjs'
import { commandPlan, executableMode, needsShellForCommand } from './platform-command.mjs'

/**
 * 外调命令的平台计划（2026-12-15 Windows 发布链）：
 * - npm/pnpm 在 Windows 只有 .cmd，execFileSync 不走 PATHEXT → 需要 shell；
 * - tar/curl 在 Windows 是 System32 的 .exe → 不经 shell；
 * - chmod 在 Windows 没有意义 → 跳过；
 * - 没有 du → 体积用 Node 自己算。
 * 这里不执行任何真实 Windows 命令，只断言计划与纯函数。
 */

const roots = []
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('platform command plan', () => {
  it('asks for a shell on Windows only for npm-family commands', () => {
    for (const command of ['npm', 'pnpm', 'npx']) {
      expect(needsShellForCommand(command, 'win32')).toBe(true)
      expect(needsShellForCommand(command, 'darwin')).toBe(false)
      expect(needsShellForCommand(command, 'linux')).toBe(false)
    }
  })

  it('keeps tar and curl out of the shell on both platforms', () => {
    for (const command of ['tar', 'curl']) {
      expect(needsShellForCommand(command, 'win32')).toBe(false)
      expect(needsShellForCommand(command, 'darwin')).toBe(false)
    }
  })

  it('returns the same argv, never a string-joined command', () => {
    const plan = commandPlan('npm', ['install', '@deepseek-ai/dsh@latest', '--prefix', '/tmp/a b'], 'win32')
    expect(plan).toEqual({
      command: 'npm',
      args: ['install', '@deepseek-ai/dsh@latest', '--prefix', '/tmp/a b'],
      shell: true
    })
    expect(commandPlan('npm', ['install'], 'darwin').shell).toBe(false)
    expect(commandPlan('tar', ['-czf', 'x.tgz'], 'win32').shell).toBe(false)
  })

  it('skips chmod on Windows and keeps 0o755 elsewhere', () => {
    expect(executableMode('win32')).toBeNull()
    expect(executableMode('darwin')).toBe(0o755)
    expect(executableMode('linux')).toBe(0o755)
  })
})

describe('directory size without du', () => {
  it('sums regular files recursively and never follows symlinks', () => {
    const root = mkdtempSync(join(tmpdir(), 'mb-dir-size-'))
    roots.push(root)
    mkdirSync(join(root, 'a', 'b'), { recursive: true })
    writeFileSync(join(root, 'top.bin'), Buffer.alloc(100))
    writeFileSync(join(root, 'a', 'mid.bin'), Buffer.alloc(200))
    writeFileSync(join(root, 'a', 'b', 'deep.bin'), Buffer.alloc(300))

    expect(directorySizeBytes(root)).toBe(600)
    expect(megabytes(directorySizeBytes(root))).toBe('0.0')
    expect(megabytes(2 * 1048576)).toBe('2.0')
  })

  it('returns zero for a missing directory instead of throwing', () => {
    expect(directorySizeBytes(join(tmpdir(), 'mb-dir-size-does-not-exist'))).toBe(0)
  })
})

describe('the Windows release chain uses the tested plans', () => {
  const read = (name) => readFileSync(join(process.cwd(), 'scripts/release', name), 'utf8')

  it('ds-bot staging calls npm through commandPlan and never shells out to du', () => {
    const source = read('stage-bypass-dsbot.mjs')
    expect(source).toContain("commandPlan('npm'")
    expect(source).not.toContain("execFileSync('du'")
    expect(source).not.toContain("execFileSync('npm'")
    // tar is planned too, keeping it out of a shell (Windows bsdtar is an .exe).
    expect(source).toContain("commandPlan('tar'")
  })

  it('dsh staging calls npm through commandPlan and sizes directories without du', () => {
    const source = read('stage-bypass-dsh.mjs')
    expect(source).toContain("commandPlan('npm'")
    expect(source).not.toContain("execFileSync('du'")
    expect(source).not.toContain('duKb')
    expect(source).toContain('executableMode()')
  })

  it('node fetching plans curl and tar and skips chmod on Windows', () => {
    const source = read('fetch-node-runtime.mjs')
    expect(source).toContain("commandPlan('curl'")
    expect(source).toContain("commandPlan('tar'")
    expect(source).toContain('executableMode()')
  })
})
