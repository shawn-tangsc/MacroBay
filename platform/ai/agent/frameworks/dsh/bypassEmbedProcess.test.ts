import { BYPASS_PRESETS } from './bypassEmbedPresets.ts'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { preconditionFailure, resolveBypassEmbedConfig } from './bypassEmbedConfig.ts'
import { BYPASS_WORKSPACE_TITLE } from './bypassEmbedWorkspace.ts'
import { createBypassEmbedProcess, type BypassEmbedProcessDeps } from './bypassEmbedProcess.ts'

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

/**
 * 测试配置：**不许依赖本机装没装 DSH**（CI runner 上没有那套 `/Applications/DeepSeek Harness.app`）。
 *
 * 这些用例本来就用假 spawn、不真起进程；env 覆盖只是让 `preconditionFailure` 直接放行，
 * 生产那条「缺启动器就拦住」的判据一个字没动（下面有一条用例专门钉它）。
 */
function testConfig(root: string): ReturnType<typeof resolveBypassEmbedConfig> {
  return resolveBypassEmbedConfig({
    userDataDir: root,
    isPackaged: false,
    resourcesPath: '/nonexistent',
    env: { MACROBAY_BYPASS_EMBED_COMMAND: 'test-launcher' }
  })
}


/**
 * 预置那一步现在是 `await` 的（`bypassEmbedStartPreparation`）：spawn 落在微任务之后。
 * 用例里「start 之后立刻 emit 地址」的写法先让一个宏任务过去，进程才真的被起出来。
 * 这是对**时序**的等待，不是对结果的放宽：地址行到得晚于进程，本来就不可能更早。
 */
const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0) })

const roots: string[] = []
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-bypass-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function make(input: { root: string; spawn: BypassEmbedProcessDeps['spawn']; readProcess?: BypassEmbedProcessDeps['readProcess']; kill?: BypassEmbedProcessDeps['kill']; now?: () => number; timeoutMs?: number; autostartDelayMs?: number; onLog?: (event: string, fields?: Record<string, unknown>) => void; onReady?: (info: { url: string; port: number }) => void; resolveCredential?: () => Promise<{ ok: true; env: Readonly<Record<string, string>> } | { ok: false; snapshot: unknown }>; sweepOrphans?: () => void; resolveProxy?: () => Promise<{ decision: { kind: 'direct' } | { kind: 'proxy'; url: string }; bypassRules: string } | null>; sharedWritingBlock?: string; presetsFailure?: (reason: string) => void }) {
  const config = { ...testConfig(input.root), startTimeoutMs: input.timeoutMs ?? 200 }
  const kills: Array<{ pid: number; signal: string }> = []
  const process = createBypassEmbedProcess({
    config,
    killGraceMs: 5,
    ...(input.autostartDelayMs === undefined ? {} : { autostartDelayMs: input.autostartDelayMs }),
    ...(input.onLog === undefined ? {} : { onLog: input.onLog }),
    ...(input.onReady === undefined ? {} : { onReady: input.onReady }),
    ...(input.resolveCredential === undefined ? {} : { resolveCredential: input.resolveCredential }),
    ...(input.sweepOrphans === undefined ? {} : { sweepOrphans: input.sweepOrphans }),
    ...(input.resolveProxy === undefined ? {} : { resolveProxy: input.resolveProxy }),
    ...(input.sharedWritingBlock === undefined ? {} : { sharedWritingBlock: input.sharedWritingBlock }),
    ...(input.presetsFailure === undefined ? {} : { onPresetsFailure: input.presetsFailure }),
    deps: {
      spawn: input.spawn,
      readProcess: input.readProcess ?? (() => ({ command: 'x', startedAt: 'y' })),
      kill: input.kill ?? ((pid, signal) => { kills.push({ pid, signal }) }),
      now: input.now ?? (() => 0)
    }
  })
  return { process, config, kills }
}

describe('旁路进程：把观潮的代理如实传下去', () => {
  it('解析出代理 → spawn 的 env 里大小写两套都在，NO_PROXY 含回环', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process } = make({
      root,
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveProxy: async () => ({ decision: { kind: 'proxy', url: 'http://127.0.0.1:7888' }, bypassRules: '*.internal' })
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5040/?token=t\\n'))
    await pending
    const env = (spawn.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env
    expect(env.HTTP_PROXY).toBe('http://127.0.0.1:7888')
    expect(env.https_proxy).toBe('http://127.0.0.1:7888')
    expect(env.NO_PROXY).toContain('127.0.0.1')
    expect(env.NO_PROXY).toContain('*.internal')
  })

  it('解析不出来 → 不启动（裸连会把「代理没配」伪装成「网站坏了」）', async () => {
    const spawn = vi.fn()
    const { process } = make({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveProxy: async () => null
    })
    const state = await process.start()
    expect(state).toEqual({ status: 'failed', reason: 'proxy-unresolvable' })
    expect(spawn).not.toHaveBeenCalled()
  })
})

describe('旁路进程：起之前写入内置智能体', () => {
  it('start 之后 profile 覆盖层里有全部预置（chief + 十二生肖）与默认 chief', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const marker = '共用写规则-MARKER-被原样烘进 patch'
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      sharedWritingBlock: marker
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5060/?token=t\\n'))
    await pending
    const patch = readFileSync(join(config.root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('观潮内置智能体')
    expect(patch).toContain('default: chief')
    // 预置条数跟着名单走（不写死）：每个预置一条，外加频道那条受限 preset。
    // 2026-12-11：名单已含 12 生肖 + 4 写手 + 4 小弟 + chief，条数会随小弟增减而变。
    expect((patch.match(/dsh-agent-preset'/g) ?? []).length).toBe(BYPASS_PRESETS.length + 1)
    // 注入值原样烘进去（不是手抄的固定文本）
    expect(patch).toContain(marker)
  })
})

describe('旁路进程：拿不到共用写法就不写预置', () => {
  it('sharedWritingBlock 缺失 → 不写花名册（不写一个少了共用写法的 chief）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const failure = vi.fn()
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      presetsFailure: failure
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5061/?token=t\\n'))
    await pending
    const patchFile = join(config.root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml')
    const text = existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : ''
    expect(text).not.toContain('观潮内置智能体')
  })
})

describe('旁路进程：单飞（一次打开只许一个子进程）', () => {
  it('两个并发 start 只 spawn 一次（dev StrictMode 双挂载就是这个形状）', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process } = make({ root: tempRoot(), spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'] })
    // 关键：**不 await 第一个**就发第二个——这正是真机里的形状（两次 attach 前后脚到）。
    const first = process.start()
    await tick()
    const second = process.start()
    await tick()
    expect(spawn).toHaveBeenCalledTimes(1)
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5050/?token=t\\n'))
    await expect(first).resolves.toMatchObject({ status: 'ready' })
    await expect(second).resolves.toMatchObject({ status: 'ready' })
    expect(spawn).toHaveBeenCalledTimes(1)
  })

  it('首次拿不到凭据也不拦启动：宿主照常起来，env 里不带 Key', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    let attempt = 0
    const { process } = make({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveCredential: async () => {
        attempt += 1
        // start() 内仍会给 vault 三次机会；三次都拿不到只记日志，不阻止启动。
        return attempt <= 3
          ? { ok: false as const, snapshot: { kind: 'key-unreadable', providers: [], attempt } }
          : { ok: true as const, env: { DEEPSEEK_API_KEY: 'sk' } }
      }
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1), { timeout: 5000 })
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5051/?token=t\\n'))
    await expect(pending).resolves.toMatchObject({ status: 'ready' })
    expect(attempt).toBe(3)
    const env = (spawn.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env
    expect(env.DEEPSEEK_API_KEY).toBeUndefined()
  })

  it('在途时 restart 不会另起一份（等它落定再重启）', async () => {
    const first = fakeChild(7001)
    const spawn = vi.fn(() => first)
    const { process } = make({ root: tempRoot(), spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'] })
    const started = process.start()
    await tick()
    const restarted = process.restart()
    await tick()
    expect(spawn).toHaveBeenCalledTimes(1)
    first.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5052/?token=t\\n'))
    await started
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2))
    expect(restarted).toBeInstanceOf(Promise)
  })
})

describe('旁路进程：代际（2026-12-09 真机「一次打开两个进程」）', () => {
  it('被 restart 换下来的旧进程迟到退出，不许把新一代判死、也不许再排一次自动拉起', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const root = tempRoot()
    const first = fakeChild(6101)
    const second = fakeChild(6102)
    const spawned: FakeChild[] = []
    const kills: Array<{ pid: number; signal: string }> = []
    const config = { ...testConfig(root), startTimeoutMs: 500 }
    const process = createBypassEmbedProcess({
      config,
      killGraceMs: 5,
      onLog: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }),
      deps: {
        spawn: (() => {
          const child = spawned.length === 0 ? first : second
          spawned.push(child)
          return child
        }) as unknown as BypassEmbedProcessDeps['spawn'],
        readProcess: () => ({ command: 'x', startedAt: 'y' }),
        kill: (pid, signal) => { kills.push({ pid, signal }) },
        now: () => 0
      }
    })

    const started = process.start()
    await tick()
    first.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5053/?token=t\n'))
    await expect(started).resolves.toMatchObject({ status: 'ready' })

    const restarted = process.restart()
    await tick()
    await vi.waitFor(() => expect(spawned).toHaveLength(2))
    expect(kills).toEqual([{ pid: 6101, signal: 'SIGTERM' }])

    // 旧一代被 SIGTERM 之后才到的 exit：真机上它的 code=0、signal=null，且比新一代 spawn 晚 1–2ms。
    first.emit('exit', 0, null)

    // 新一代仍在起：状态没被判死，也没有排第二次拉起（这是真机上「多起一份」的直接原因）
    expect(process.state().status).toBe('starting')
    expect(logs.some((entry) => entry.event === 'autostart')).toBe(false)
    expect(logs.some((entry) => entry.event === 'bypass.state' && entry.fields?.status === 'failed')).toBe(false)
    // 旧一代的退出只解释它自己：记成「我们自己杀的 + 上一代」，不再是「自己崩了」
    const exitLog = logs.find((entry) => entry.event === 'child exit')
    expect(exitLog?.fields).toMatchObject({ code: 0, signal: null, intentional: true, superseded: true })
    // 发起方点名：这次「又起一份」是 restart 来的，不是页面/自动拉起
    expect(logs.filter((entry) => entry.event === 'start-requested').map((entry) => entry.fields?.via)).toEqual([
      'start',
      'restart'
    ])

    second.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5054/?token=t\n'))
    await expect(restarted).resolves.toMatchObject({ status: 'ready' })
  })
})

describe('旁路进程：启动超时只判「这一代」，运行时死掉要有人接管（2026-12-16 真机）', () => {
  it('定时器被主线程卡顿拖迟到 → 不杀子进程、不落 start-timeout；地址到了照样 ready', async () => {
    const child = fakeChild(7401)
    const kills: Array<{ pid: number; signal: string }> = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    let clock = 0
    const { process } = make({
      root: tempRoot(),
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      kill: (pid, signal) => { kills.push({ pid, signal }) },
      now: () => clock,
      timeoutMs: 30,
      onLog: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    const started = process.start()
    await tick()
    // 主线程卡了 4 分钟：30ms 的定时器这时才被调用（真机 overshoot 232 秒）。
    clock = 240_000
    await new Promise((resolve) => setTimeout(resolve, 40))
    // 唯一判据：不许杀、不许判死——子进程还活着，只是我们刚才读不到它。
    expect(kills).toEqual([])
    expect(process.state()).toEqual({ status: 'starting' })
    expect(logs.some((entry) => entry.event === 'bypass.state' && entry.fields?.status === 'failed')).toBe(false)
    // 它其实只是慢：地址随后从管道里出来（真机 21:04:53.124 那一行）。
    clock = 240_010
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:64393/?token=t\n'))
    expect(process.state()).toMatchObject({ status: 'ready', port: 64393 })
    await expect(started).resolves.toMatchObject({ status: 'starting' })
  })

  it('已判超时并收掉的那一代，迟到的地址行不许把状态改回 ready（真机把它写成 ready 挂在死端口上）', async () => {
    const child = fakeChild(7402)
    const onReady = vi.fn()
    const { process, kills } = make({
      root: tempRoot(),
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      timeoutMs: 30,
      onReady
    })
    await expect(process.start()).resolves.toMatchObject({ status: 'failed' })
    // 收到 SIGTERM 之后才打印的地址：真机比 failed 晚 10.3 秒。
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:64393/?token=t\n'))
    expect(process.state().status).toBe('failed')
    expect(onReady).not.toHaveBeenCalled()
    expect(kills).toEqual([{ pid: 7402, signal: 'SIGTERM' }])
  })

  it('ready 之后子进程死掉：状态变具名失败并自动拉起一次，不许永远停在 ready', async () => {
    const first = fakeChild(7403)
    const second = fakeChild(7404)
    const queue = [first, second]
    const spawn = vi.fn(() => queue.shift()!)
    const { process } = make({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      timeoutMs: 500,
      autostartDelayMs: 20
    })
    const started = process.start()
    await tick()
    first.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5101/?token=t\n'))
    await expect(started).resolves.toMatchObject({ status: 'ready' })
    first.exitCode = 1
    first.emit('exit', 1, null)
    expect(process.state()).toMatchObject({ status: 'failed' })
    expect(String((process.state() as { reason?: string }).reason)).toContain('process-exited')
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2), { timeout: 2_000 })
  })

  it('状态停在 ready 但子进程句柄已经没了：不许交回过期地址，要重新起一份', async () => {
    const first = fakeChild(7405)
    const second = fakeChild(7406)
    const queue = [first, second]
    const spawn = vi.fn(() => queue.shift()!)
    const { process } = make({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      timeoutMs: 500
    })
    const started = process.start()
    await tick()
    first.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5102/?token=t\n'))
    await expect(started).resolves.toMatchObject({ status: 'ready' })
    // exit 事件没送到（真机被当成 superseded 放过），只有句柄记得它已经死了。
    first.exitCode = 0
    const again = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2), { timeout: 2_000 })
    second.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5103/?token=t\n'))
    await expect(again).resolves.toMatchObject({ status: 'ready', port: 5103 })
  })
})

describe('旁路进程：起之前先扫孤儿', () => {
  it('start 之前调用一次 sweepOrphans（观潮被强退时子进程会留下来）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const sweepOrphans = vi.fn()
    const { process } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      sweepOrphans
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5030/?token=t\\n'))
    await pending
    expect(sweepOrphans).toHaveBeenCalledTimes(1)
  })
})

describe('旁路进程：起进程前预置它的数据（目录 + 名字）', () => {
  it('把 documentsDirectory 写进它自己的 profile 覆盖层（不是 --patch：安装版不认那个参数）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process, config } = make({ root, spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5020/?token=t\\n'))
    await pending

    const patchFile = join(config.root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml')
    expect(existsSync(patchFile)).toBe(true)
    const patch = readFileSync(patchFile, 'utf8')
    expect(patch).toContain('- id: workspace-controller')
    expect(patch).toContain(`documentsDirectory: ${JSON.stringify(config.workspaceDirectory)}`)
    expect(patch).not.toContain('API_KEY')

    const args = (spawn.mock.calls[0] as unknown as [string, string[]])[1]
    expect(args).not.toContain('--patch')
  })

  it('默认工作区标题在起进程前被改成 macrobay-workspace（存档里原来叫 default-workspace）', async () => {
    const root = tempRoot()
    const config = testConfig(root)
    const storePath = join(config.root, 'dsh-home', 'storages', 'workspace.json')
    mkdirSync(join(config.root, 'dsh-home', 'storages'), { recursive: true })
    writeFileSync(storePath, JSON.stringify({
      global: { initialized: true, workspaceIds: ['w1'], defaultWorkspaceId: 'w1' },
      tables: { workspaces: { w1: { path: '/x/default-workspace', title: 'default-workspace' } } }
    }), 'utf8')

    const child = fakeChild()
    const { process } = make({ root, spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'] })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5021/?token=t\\n'))
    await pending

    const after = JSON.parse(readFileSync(storePath, 'utf8')) as { tables: { workspaces: Record<string, { title: string }> } }
    expect(after.tables.workspaces['w1']?.title).toBe(BYPASS_WORKSPACE_TITLE)
    // 备份先落盘
    expect(existsSync(`${storePath}.before-rename.bak`)).toBe(true)
  })
})

describe('旁路进程：没有模型凭据也照常启动', () => {
  it('resolveCredential 拿不到 → 照常 spawn，env 里没有 DEEPSEEK_API_KEY', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process } = make({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveCredential: async () => ({ ok: false as const, snapshot: { kind: 'no-provider', providers: [] } })
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1), { timeout: 5000 })
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5011/?token=t\\n'))
    await expect(pending).resolves.toMatchObject({ status: 'ready' })
    const env = (spawn.mock.calls[0] as unknown as [string, string[], { env: Record<string, string> }])[2].env
    expect(env.DEEPSEEK_API_KEY).toBeUndefined()
  })

  it('拿到凭据 → 原样进子进程 env（DEEPSEEK_API_KEY），且不进状态/记录', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const root = tempRoot()
    const { process, config } = make({
      root,
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      resolveCredential: async () => ({ ok: true as const, env: { DEEPSEEK_API_KEY: 'sk-injected-into-env' } })
    })
    const pending = process.start()
    await tick()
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
    await tick()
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
    await tick()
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
    await tick()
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
    await tick()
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
    await tick()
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
    await tick()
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
    const config = testConfig(root)
    mkdirSync(config.root, { recursive: true })
    record(config.root, { pid: 9001, startedAt: 'Thu Dec 4 10:00:00 2026', command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web' })
    const child = fakeChild()
    const { process, kills } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => ({ command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web', startedAt: 'Thu Dec 4 10:00:00 2026' })
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5004/?token=t\n'))
    await pending
    expect(kills.some((entry) => entry.pid === 9001)).toBe(true)
  })

  it('启动时刻不同（别人的进程）→ 一个都不杀', async () => {
    const root = tempRoot()
    const config = testConfig(root)
    mkdirSync(config.root, { recursive: true })
    record(config.root, { pid: 9002, startedAt: 'Thu Dec 4 10:00:00 2026', command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web' })
    const child = fakeChild()
    const { process, kills } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => ({ command: '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness --expose-internals …/cli.js --profile web', startedAt: 'Fri Dec 5 09:00:00 2026' })
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5005/?token=t\n'))
    await pending
    expect(kills.some((entry) => entry.pid === 9002)).toBe(false)
  })

  it('记录说 pid 已不在 → 不杀，也不报错', async () => {
    const root = tempRoot()
    const config = testConfig(root)
    mkdirSync(config.root, { recursive: true })
    record(config.root, { pid: 9003, startedAt: 'x', command: '/some/launcher/dsh' })
    const child = fakeChild()
    const { process, kills } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      readProcess: () => null
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5006/?token=t\n'))
    await pending
    expect(kills).toHaveLength(0)
  })
})

describe('旁路进程：把观潮的 MCP 端点交给它（失败不许拖死页面）', () => {
  const dshPatch = (configRoot: string): string => join(configRoot, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml')

  it('起服务 → 写配置 → 才 spawn（顺序：配置里必须是已经定好的端口）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const logs: string[] = []
    const order: string[] = []
    const { process, config } = makeWithMcp({
      root,
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      startMcp: async () => {
        order.push('start-mcp')
        return { url: 'http://127.0.0.1:53195/mcp', token: 'tok-abc' }
      },
      onMcpLog: (line) => logs.push(line)
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    order.push('spawn')
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5040/?token=t\n'))
    await pending
    expect(order).toEqual(['start-mcp', 'spawn'])
    const patch = readFileSync(dshPatch(config.root), 'utf8')
    expect(patch).toContain('http://127.0.0.1:53195/mcp')
    expect(patch).toContain('Bearer tok-abc')
    expect(logs).toContain('mcp-config-written port=53195')
    // 令牌不进日志
    expect(logs.join('\n')).not.toContain('tok-abc')
  })

  it('没有工具（startMcp 返回 null）→ 照常起子进程，只留具名日志', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const logs: string[] = []
    const { process, config } = makeWithMcp({
      root,
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      startMcp: async () => null,
      onMcpLog: (line) => logs.push(line)
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5040/?token=t\n'))
    const state = await pending
    expect(state.status).toBe('ready')
    expect(logs).toContain('mcp-server-unavailable')
    // 覆盖层本身还会有预置行（那是另一件事），关键是**没有**我们这段 MCP 声明。
    const patch = existsSync(dshPatch(config.root)) ? readFileSync(dshPatch(config.root), 'utf8') : ''
    expect(patch).not.toContain('dsh-mcp-client')
  })

  it('起服务抛错 → 照常起子进程，日志里是具名原因', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const logs: string[] = []
    const { process } = makeWithMcp({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      startMcp: async () => { throw new Error('EADDRINUSE') },
      onMcpLog: (line) => logs.push(line)
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5040/?token=t\n'))
    expect((await pending).status).toBe('ready')
    expect(logs).toContain('mcp-server-failed: EADDRINUSE')
  })

  it('端点写不进配置 → 照常起子进程，报 mcp-config-failed', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const logs: string[] = []
    // 端点不合格（空令牌）：写配置这一步会具名失败，子进程照常起。
    const { process } = makeWithMcp({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      startMcp: async () => ({ url: 'http://127.0.0.1:53195/mcp', token: ' ' }),
      onMcpLog: (line) => logs.push(line)
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5040/?token=t\n'))
    expect((await pending).status).toBe('ready')
    expect(logs.some((line) => line.startsWith('mcp-config-failed:'))).toBe(true)
  })

  it('退出收掉 MCP（与子进程同生共死）', async () => {
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const stopMcp = vi.fn(async () => {})
    const { process } = makeWithMcp({
      root: tempRoot(),
      spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'],
      startMcp: async () => ({ url: 'http://127.0.0.1:53195/mcp', token: 'tok' }),
      stopMcp
    })
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1))
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5040/?token=t\n'))
    await pending
    process.dispose()
    await vi.waitFor(() => expect(stopMcp).toHaveBeenCalledTimes(1))
  })
})

function makeWithMcp(input: {
  root: string
  spawn: BypassEmbedProcessDeps['spawn']
  startMcp?: () => Promise<{ url: string; token: string } | null>
  stopMcp?: () => Promise<void>
  onMcpLog?: (line: string) => void
}) {
  const config = { ...testConfig(input.root), startTimeoutMs: 500 }
  const process = createBypassEmbedProcess({
    config,
    killGraceMs: 5,
    ...(input.startMcp === undefined ? {} : { startMcp: input.startMcp }),
    ...(input.stopMcp === undefined ? {} : { stopMcp: input.stopMcp }),
    ...(input.onMcpLog === undefined ? {} : { onMcpLog: input.onMcpLog }),
    deps: {
      spawn: input.spawn,
      readProcess: () => ({ command: 'x', startedAt: 'y' }),
      kill: () => {},
      now: () => 0
    }
  })
  return { process, config }
}

describe('旁路进程：起之前预置「首启说明已看过」', () => {
  it('start 之后覆盖层里有 ui-settings-general 的确认版本（首启不弹它的说明）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn']
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5070/?token=t\n'))
    await pending
    const patch = readFileSync(join(config.root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('- id: ui-settings-general')
    expect(patch).toContain('welcomeNoticeVersion')
  })
})

describe('旁路进程：团队形态（ds-bot）默认关闭', () => {
  const readPatch = (root: string): string => join(root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml')

  it('不打开开关 → 覆盖层里不出现 ds-bot 的出厂策略行（与今天逐字相同）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn']
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5080/?token=t\n'))
    await pending
    const patch = readFileSync(join(config.root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(patch).not.toContain('观潮出厂策略')
    expect(patch).not.toContain('updateCheck')
    expect(existsSync(join(config.root, 'dsh-home', 'bot', 'state.json'))).toBe(false)
  })

  it('打开开关 → 起进程前写好出厂策略与花名册', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const { process, config } = makeWithDsBot({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      dsBotEnabled: true
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5081/?token=t\n'))
    await pending
    const patch = readFileSync(join(config.root, 'dsh-home', 'profiles', 'web', 'cordis.patch.yml'), 'utf8')
    expect(patch).toContain('updateCheck: false')
    expect(patch).toContain('codeMode:')
    // 只写策略块，不伪造 Bot（bot id 就是会话 id，伪造的会话打不开）。
    expect(existsSync(join(config.root, 'dsh-home', 'bot', 'state.json'))).toBe(false)
  })
})

function makeWithDsBot(input: {
  root: string
  spawn: BypassEmbedProcessDeps['spawn']
  dsBotEnabled: boolean
  dsBotBundleRoot?: string
  onDsBotFailure?: (reason: string) => void
}) {
  const config = { ...testConfig(input.root), startTimeoutMs: 500 }
  return {
    config,
    process: createBypassEmbedProcess({
      config,
      killGraceMs: 5,
      dsBotEnabled: input.dsBotEnabled,
      ...(input.dsBotBundleRoot === undefined ? {} : { dsBotBundleRoot: input.dsBotBundleRoot }),
      ...(input.onDsBotFailure === undefined ? {} : { onDsBotFailure: input.onDsBotFailure }),
      deps: {
        spawn: input.spawn,
        readProcess: () => ({ command: 'x', startedAt: 'y' }),
        kill: () => {},
        now: () => 0
      }
    })
  }
}

describe('旁路进程：首启就把工作区名字种好', () => {
  it('第一次启动前存档里已经有 macrobay-workspace（不是等第二次改）', async () => {
    const root = tempRoot()
    const child = fakeChild()
    const { process, config } = make({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn']
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5090/?token=t\n'))
    await pending
    const store = JSON.parse(readFileSync(join(config.root, 'dsh-home', 'storages', 'workspace.json'), 'utf8')) as {
      tables: { workspaces: Record<string, { title: string }> }
    }
    const rows = Object.values(store.tables.workspaces)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.title).toBe(BYPASS_WORKSPACE_TITLE)
  })
})

describe('旁路进程：app 被移动后，第一次启动就自愈', () => {
  const makeBundle = (version = '0.4.3'): string => {
    const dir = mkdtempSync(join(tmpdir(), 'mb-bundle-'))
    roots.push(dir)
    mkdirSync(join(dir, 'node_modules', 'ws'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'ds-bot', version }), 'utf8')
    return dir
  }

  it('启动时发现链接悬空 → 先重连再 spawn，第一次启动就能加载', async () => {
    const root = tempRoot()
    const bundle = makeBundle()
    const profileDir = join(testConfig(root).root, 'dsh-home', 'profiles', 'web')
    // 先制造一个悬空链接（模拟 app 被挪走后的状态）
    mkdirSync(join(profileDir, 'node_modules'), { recursive: true })
    symlinkSync(join(bundle, '..', 'gone'), join(profileDir, 'node_modules', 'ds-bot'), 'dir')

    const child = fakeChild()
    const { process } = makeWithDsBot({
      root,
      spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'],
      dsBotEnabled: true,
      dsBotBundleRoot: bundle
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5091/?token=t\n'))
    await pending
    // 链接已经指向当前包位置，版本读得出来
    const resolved = realpathSync(join(profileDir, 'node_modules', 'ds-bot'))
    expect(resolved).toBe(realpathSync(bundle))
  })
})

describe('旁路进程：失败必须留痕（2026-12-05 查不动的那次）', () => {
  it('拿不到凭据 → 日志里有 bypass.credential，宿主照常启动', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const root = tempRoot()
    const child = fakeChild()
    const spawn = vi.fn(() => child)
    const { process } = (() => {
      const config = { ...testConfig(root), startTimeoutMs: 200 }
      return {
        process: createBypassEmbedProcess({
          config,
          killGraceMs: 5,
          resolveCredential: async () => ({ ok: false as const, snapshot: { kind: 'no-provider', providers: [] } }),
          onLog: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }),
          deps: { spawn: spawn as unknown as BypassEmbedProcessDeps['spawn'], readProcess: () => ({ command: 'x', startedAt: 'y' }), kill: () => {}, now: () => 0 }
        })
      }
    })()
    const pending = process.start()
    await tick()
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1), { timeout: 5000 })
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5020/?token=t\\n'))
    const state = await pending
    expect(state.status).toBe('ready')
    expect(logs.some((entry) => entry.event === 'bypass.credential')).toBe(true)
    expect(logs.some((entry) => entry.event === 'bypass.credential' && entry.fields?.snapshot !== undefined)).toBe(true)
  })

  it('启动过程抛错 → bypass.start-threw，且返回具名失败（不是把异常丢给渲染层）', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const root = tempRoot()
    const config = { ...testConfig(root), startTimeoutMs: 200 }
    const process = createBypassEmbedProcess({
      config,
      killGraceMs: 5,
      resolveCredential: async () => { throw new Error('vault-unreadable') },
      onLog: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }),
      deps: { spawn: (() => fakeChild()) as unknown as BypassEmbedProcessDeps['spawn'], readProcess: () => ({ command: 'x', startedAt: 'y' }), kill: () => {}, now: () => 0 }
    })
    const state = await process.start()
    expect(state).toEqual({ status: 'failed', reason: 'start-threw' })
    expect(logs.some((entry) => entry.event === 'bypass.start-threw' && String(entry.fields?.message).includes('vault-unreadable'))).toBe(true)
  })

  it('每次启动把覆盖层里实际有哪几段记进日志', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const root = tempRoot()
    const child = fakeChild()
    const config = { ...testConfig(root), startTimeoutMs: 500 }
    const process = createBypassEmbedProcess({
      config,
      killGraceMs: 5,
      sharedWritingBlock: '共用写法',
      onLog: (event, fields) => logs.push({ event, ...(fields === undefined ? {} : { fields }) }),
      deps: { spawn: (() => child) as unknown as BypassEmbedProcessDeps['spawn'], readProcess: () => ({ command: 'x', startedAt: 'y' }), kill: () => {}, now: () => 0 }
    })
    const pending = process.start()
    await tick()
    child.stdout.emit('data', Buffer.from('dsh web: http://127.0.0.1:5092/?token=t\n'))
    await pending
    const patchLog = logs.find((entry) => entry.event === 'bypass.patch')
    expect(String(patchLog?.fields?.sections)).toContain('presets')
    expect(String(patchLog?.fields?.sections)).toContain('notice')
  })
})

/**
 * 上面全部用例都把启动器指成假的（`testConfig`），**这条守住生产那条真判据**：
 * 没装 DSH 的机器上必须如实拦住并指名路径，不能因为测试放开了就跟着放开。
 */
describe('缺启动器时如实拦住（生产判据，不随测试放开）', () => {
  it('installed dsh launcher 不存在 → launch-missing，并点名那条路径', () => {
    expect(preconditionFailure({
      label: 'installed dsh launcher' as const,
      command: '/definitely/not/installed/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
      argsPrefix: []
    })).toBe('launch-missing: /definitely/not/installed/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh')
  })

  it('env 显式覆盖不受此限（开发期故意指到另一个解包目录）', () => {
    expect(preconditionFailure({
      label: 'env override' as const,
      command: '/definitely/not/installed/dsh',
      argsPrefix: []
    })).toBeNull()
  })
})
