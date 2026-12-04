import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { resolveBypassEmbedConfig } from './bypassEmbedConfig'
import { createBypassEmbedProcess, type BypassEmbedProcessDeps } from './bypassEmbedProcess'

/**
 * 旁路进程的四条硬约束（设计稿 §2.1）：懒启动、地址只从 stdout 解析、HOME 隔离、残留三重匹配才清理。
 *
 * 这里全部用假 spawn，**不真的起进程**：真启动是用户那次真机验收，不在单测里做。
 */

type FakeChild = EventEmitter & {
  pid: number
  stdout: EventEmitter
  stderr: EventEmitter
  exitCode: number | null
  signalCode: string | null
}

function fakeChild(pid = 4242): FakeChild {
  const child = new EventEmitter() as FakeChild
  child.pid = pid
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.exitCode = null
  child.signalCode = null
  return child
}

const roots: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-bypass-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function make(input: { root: string; spawn: BypassEmbedProcessDeps['spawn']; readProcess?: BypassEmbedProcessDeps['readProcess']; kill?: BypassEmbedProcessDeps['kill']; timeoutMs?: number; resolveCredential?: () => Promise<Readonly<Record<string, string>> | null> }) {
  const config = { ...resolveBypassEmbedConfig({ userDataDir: input.root, isPackaged: false, resourcesPath: '/nonexistent' }), startTimeoutMs: input.timeoutMs ?? 200 }
  const kills: Array<{ pid: number; signal: string }> = []
  const process = createBypassEmbedProcess({
    config,
    killGraceMs: 5,
    ...(input.resolveCredential === undefined ? {} : { resolveCredential: input.resolveCredential }),
    deps: {
      spawn: input.spawn,
      readProcess: input.readProcess ?? (() => ({ command: 'x', startedAt: 'y' })),
      kill: input.kill ?? ((pid, signal) => { kills.push({ pid, signal }) }),
      now: () => 0
    }
  })
  return { process, config, kills }
}

describe('旁路进程：默认工作区被指到我们自己的目录下', () => {
  it('启动前写下它支持的 --patch 覆盖层，并把它带给进程', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process, config } = make({ root, spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5020/?token=t\n'))
    await pending

    // 覆盖层内容：只覆盖 workspace-controller 的 documentsDirectory，指向旁路私有根。
    const patch = readFileSync(config.patchFile, 'utf8')
    expect(patch).toContain('- id: workspace-controller')
    expect(patch).toContain('documentsDirectory:')
    expect(patch).toContain(config.workspaceDirectory)
    expect(config.workspaceDirectory.startsWith(config.root)).toBe(true)
    expect(existsSync(config.workspaceDirectory)).toBe(true)
    // 不含凭据
    expect(patch).not.toContain('API_KEY')

    // 进程真的带上了 --patch
    const args = (spawn.mock.calls[0] as unknown as [string, string[]])[1]
    expect(args).toContain('--patch')
    expect(args[args.indexOf('--patch') + 1]).toBe(config.patchFile)
  })

  it('私有目录建不出来 → 具名失败，异常不从 start() 里冲出去', async () => {
    const root = tempRoot()
    const { process, config } = make({ root, spawn: vi.fn() as unknown as BypassEmbedProcessDeps['spawn'] })
    // 用一个「父路径是文件」的根制造写失败：把 root 建成文件而不是目录。
    rmSync(config.root, { recursive: true, force: true })
    writeFileSync(config.root, 'not a directory', 'utf8')
    const state = await process.start()
    expect(state.status).toBe('failed')
    expect(state.status === 'failed' ? state.reason : '').toContain('home-unwritable')
  })
})

describe('旁路进程：没有模型凭据就根本不启动（绝不先弹它的登录页）', () => {
  it('resolveCredential 返回 null → failed model-credential-missing，且 spawn 一次都没调', async () => {
    const spawn = vi.fn()
    const { process } = make({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveCredential: async () => null
    })
    const state = await process.start()
    expect(state).toEqual({ status: 'failed', reason: 'model-credential-missing' })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('拿到凭据 → 原样进子进程 env（DEEPSEEK_API_KEY），且不进状态/记录', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const root = tempRoot()
    const { process, config } = make({
      root,
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveCredential: async () => ({ DEEPSEEK_API_KEY: 'sk-injected-into-env' })
    })
    const pending = process.start()
    // 凭据是异步解析的：等 spawn 真的发生再喂地址，否则事件没人听。
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5010/?token=t\n'))
    const state = await pending
    expect(state.status).toBe('ready')
    const env = (spawn.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env
    expect(env.DEEPSEEK_API_KEY).toBe('sk-injected-into-env')
    // 状态里不许出现 key
    expect(JSON.stringify(state)).not.toContain('sk-injected-into-env')
    // 记录文件里也不许
    const record = readFileSync(join(config.root, 'process.json'), 'utf8')
    expect(record).not.toContain('sk-injected-into-env')
  })
})

describe('旁路进程：懒启动与地址解析', () => {
  it('造出来不 spawn —— 不点这个菜单就不该有进程', () => {
    const spawn = vi.fn()
    make({ root: tempRoot(), spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'] })
    expect(spawn).not.toHaveBeenCalled()
  })

  it('地址与端口只从 stdout 解析，state 里带 url', async () => {
    const child = fakeChild()
    const { process } = make({ root: tempRoot(), spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('booting…\ndsh web: http://127.0.0.1:51234/?token=one-shot-token\n'))
    await expect(pending).resolves.toMatchObject({ status: 'ready', port: 51234, url: 'http://127.0.0.1:51234/?token=one-shot-token' })
  })

  it('token 不进磁盘：进程记录只有 pid / 启动时刻 / 命令', async () => {
    const root = tempRoot()
    const child = fakeChild(777)
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: (pid) => ({ command: 'launcher-dsh', startedAt: `lstart-${pid}` })
    })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5001/?token=super-secret-token\n'))
    await pending
    const recordPath = join(config.root, 'process.json')
    expect(existsSync(recordPath)).toBe(true)
    const raw = readFileSync(recordPath, 'utf8')
    expect(raw).not.toContain('super-secret-token')
    expect(raw).not.toContain('token')
    expect(JSON.parse(raw)).toMatchObject({ pid: 777 })
  })

  it('记录的是 exec 之后的真实命令行，不是 launcher 路径（否则残留永远清不掉）', async () => {
    const root = tempRoot()
    const execForm = '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web'
    const child = fakeChild(888)
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => ({ command: execForm, startedAt: 'Thu Dec 4 16:00:00 2026' })
    })
    const pending = process.start()
    expect(existsSync(join(config.root, 'process.json'))).toBe(false)
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5007/?token=t\n'))
    await pending
    expect(JSON.parse(readFileSync(join(config.root, 'process.json'), 'utf8'))).toEqual({
      pid: 888,
      startedAt: 'Thu Dec 4 16:00:00 2026',
      command: execForm
    })
  })

  it('超时没打印地址 → failed，原因是具名的', async () => {
    const child = fakeChild()
    const { process } = make({ root: tempRoot(), spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'], timeoutMs: 30 })
    await expect(process.start()).resolves.toMatchObject({ status: 'failed' })
    const state = process.state()
    expect(state.status === 'failed' ? state.reason : '').toContain('start-timeout')
  })

  it('还没打印地址就退出 → failed process-exited，不是一直 starting', async () => {
    const child = fakeChild()
    const { process } = make({ root: tempRoot(), spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    child.emit('exit', 1, null)
    const state = await pending
    expect(state.status).toBe('failed')
    expect(state.status === 'failed' ? state.reason : '').toContain('process-exited')
  })

  it('HOME / DSH_HOME 落在旁路根下，并且真的建出来', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const { process, config } = make({ root, spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5002/?token=t\n'))
    await pending
    expect(existsSync(join(config.root, 'home'))).toBe(true)
    expect(existsSync(join(config.root, 'dsh-home'))).toBe(true)
  })

  it('启动命令里没有写死端口（--port 0 交给系统分配）', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process } = make({ root: tempRoot(), spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5003/?token=t\n'))
    await pending
    const args = (spawn.mock.calls[0] as unknown as [string, string[]])[1]
    expect(args).toContain('--port')
    expect(args[args.indexOf('--port') + 1]).toBe('0')
    expect(args).toContain('--host')
    expect(args[args.indexOf('--host') + 1]).toBe('127.0.0.1')
  })
})

describe('旁路进程：残留清理只在三者全同时动手', () => {
  const record = (root: string, value: Record<string, unknown>): void => {
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, 'process.json'), JSON.stringify(value), 'utf8')
  }

  it('pid + 启动时刻 + 命令都一致才 kill', async () => {
    const root = tempRoot()
    const config = resolveBypassEmbedConfig({ userDataDir: root, isPackaged: false, resourcesPath: '/nonexistent' })
    mkdirSync(config.root, { recursive: true })
    record(config.root, { pid: 9001, startedAt: 'Thu Dec 4 10:00:00 2026', command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web' })
    const child = fakeChild()
    const { process, kills } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => ({ command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web', startedAt: 'Thu Dec 4 10:00:00 2026' })
    })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5004/?token=t\n'))
    await pending
    expect(kills.some((entry) => entry.pid === 9001)).toBe(true)
  })

  it('启动时刻不同（别人的进程）→ 一个都不杀', async () => {
    const root = tempRoot()
    const config = resolveBypassEmbedConfig({ userDataDir: root, isPackaged: false, resourcesPath: '/nonexistent' })
    mkdirSync(config.root, { recursive: true })
    record(config.root, { pid: 9002, startedAt: 'Thu Dec 4 10:00:00 2026', command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web' })
    const child = fakeChild()
    const { process, kills } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => ({ command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web', startedAt: 'Fri Dec 5 09:00:00 2026' })
    })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5005/?token=t\n'))
    await pending
    expect(kills.some((entry) => entry.pid === 9002)).toBe(false)
  })

  it('记录说 pid 已不在 → 不杀，也不报错', async () => {
    const root = tempRoot()
    const config = resolveBypassEmbedConfig({ userDataDir: root, isPackaged: false, resourcesPath: '/nonexistent' })
    mkdirSync(config.root, { recursive: true })
    record(config.root, { pid: 9003, startedAt: 'x', command: '/some/launcher/dsh' })
    const child = fakeChild()
    const { process, kills } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => null
    })
    const pending = process.start()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5006/?token=t\n'))
    await pending
    expect(kills).toHaveLength(0)
  })
})
