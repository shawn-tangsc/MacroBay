import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  BYPASS_WORKSPACE_TITLE,
  ensureDefaultWorkspaceTitle,
  ensureProfileWorkspaceDirectory,
  isBypassOrphan,
  selectBypassOrphans,
  workspaceStorePath
} from './bypassEmbedWorkspace.ts'

/**
 * 「预置它的数据」的判据（用户 2026-12-04：不想自己动手改名）：
 *  - 名字：直接把 title 改成目标常量（macrobay-workspace），**幂等**（第二次一分钱都不写）、**先备份再原子替换**、**写完读回校验**；
 *  - 看不懂的存档一个字节都不写（宁可保持默认名，也不能把它的数据弄坏）；
 *  - 目录：写进它自己的 profile 覆盖层（安装版 CLI 不认 `--patch`，那条路已废弃）。
 */
const roots: string[] = []
function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-ws-'))
  roots.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function seedDefaultWorkspace(dshHome: string, title = 'default-workspace'): string {
  const storePath = workspaceStorePath(dshHome)
  mkdirSync(join(dshHome, 'storages'), { recursive: true })
  writeFileSync(storePath, JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: ['w1'], defaultWorkspaceId: 'w1' },
    tables: { workspaces: { w1: { path: '/tmp/x/default-workspace', title, sessionIds: [], createdAt: 'x', updatedAt: 'x' } } }
  }), 'utf8')
  return storePath
}

describe('默认工作区标题：改成 macrobay-workspace', () => {
  it('首次改名成功，备份先落盘，读回是目标名', () => {
    const home = tempHome()
    const storePath = seedDefaultWorkspace(home)
    expect(ensureDefaultWorkspaceTitle({ dshHome: home })).toBe('renamed')
    const read = JSON.parse(readFileSync(storePath, 'utf8')) as { tables: { workspaces: Record<string, { title: string }> } }
    expect(read.tables.workspaces['w1']?.title).toBe(BYPASS_WORKSPACE_TITLE)
    expect(existsSync(`${storePath}.before-rename.bak`)).toBe(true)
  })

  it('幂等：已经是目标名时返回 already，且文件一个字节都不变', () => {
    const home = tempHome()
    const storePath = seedDefaultWorkspace(home, BYPASS_WORKSPACE_TITLE)
    const before = readFileSync(storePath, 'utf8')
    expect(ensureDefaultWorkspaceTitle({ dshHome: home })).toBe('already')
    expect(readFileSync(storePath, 'utf8')).toBe(before)
  })

  it('还没有存档 → no-store（首次启动前没有可改的东西，不算失败）', () => {
    const home = tempHome()
    expect(ensureDefaultWorkspaceTitle({ dshHome: home })).toBe('no-store')
  })

  it('存档里没有默认工作区 → no-default-workspace（用户自己删了，别硬造）', () => {
    const home = tempHome()
    const storePath = workspaceStorePath(home)
    mkdirSync(join(home, 'storages'), { recursive: true })
    writeFileSync(storePath, JSON.stringify({ global: { initialized: true, workspaceIds: [] }, tables: { workspaces: {} } }), 'utf8')
    expect(ensureDefaultWorkspaceTitle({ dshHome: home })).toBe('no-default-workspace')
  })

  it('存档坏了 → 具名失败，且一个字节都不写', () => {
    const home = tempHome()
    const storePath = workspaceStorePath(home)
    mkdirSync(join(home, 'storages'), { recursive: true })
    writeFileSync(storePath, '{ this is not json', 'utf8')
    const result = ensureDefaultWorkspaceTitle({ dshHome: home })
    expect(result.startsWith('failed:')).toBe(true)
    expect(readFileSync(storePath, 'utf8')).toBe('{ this is not json')
  })
})

describe('目录：写进它自己的 profile 覆盖层', () => {
  it('空文件（[]）→ 写成一条 workspace-controller 覆盖', () => {
    const home = tempHome()
    const file = join(home, 'profiles', 'web', 'cordis.patch.yml')
    mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
    writeFileSync(file, '[]\n', 'utf8')
    expect(ensureProfileWorkspaceDirectory({ dshHome: home, documentsDirectory: '/tmp/ws' })).toBe('written')
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('- id: workspace-controller')
    expect(text).toContain('documentsDirectory: "/tmp/ws"')
    expect(text.trimStart().startsWith('[]')).toBe(false)
  })

  it('幂等：已经写过同样的值 → already，不重复追加', () => {
    const home = tempHome()
    expect(ensureProfileWorkspaceDirectory({ dshHome: home, documentsDirectory: '/tmp/ws' })).toBe('written')
    expect(ensureProfileWorkspaceDirectory({ dshHome: home, documentsDirectory: '/tmp/ws' })).toBe('already')
  })

  it('别的条目原样保留（只追加我们这一条，不覆盖用户的 profile 层）', () => {
    const home = tempHome()
    const file = join(home, 'profiles', 'web', 'cordis.patch.yml')
    mkdirSync(join(home, 'profiles', 'web'), { recursive: true })
    writeFileSync(file, '- id: something-else\n  config:\n    keep: true\n', 'utf8')
    ensureProfileWorkspaceDirectory({ dshHome: home, documentsDirectory: '/tmp/ws' })
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('something-else')
    expect(text).toContain('keep: true')
    expect(text).toContain('workspace-controller')
  })
})

/**
 * 残留进程判据（2026-12-04 撞到）：观潮被强退后子进程变孤儿（ppid=1），
 * 只按「上次记录的 pid」清会漏（记录已被下一次启动覆盖）。所以看两条同时命中：
 * 命令行是 `cli.js … --profile web`，且它打开着我们私有根下的文件。
 */
describe('残留进程：两条都命中才算我们的', () => {
  const root = '/Users/x/Library/Application Support/MacroBay/bypass-embed'
  const base = {
    pid: 1,
    command: '/Applications/DSH/MacOS/DSH --expose-internals /x/cli.js --profile web --host 127.0.0.1 --port 0',
    openPaths: [`${root}/dsh-home/storages/workspace.json`]
  }

  it('命令行与打开路径都中 → 是孤儿', () => {
    expect(isBypassOrphan(base, root)).toBe(true)
  })

  it('只像它、但打开的别处的东西（例如用户自己的 DSH 桌面端）→ 不动', () => {
    expect(isBypassOrphan({ ...base, openPaths: ['/Users/x/.dsh/storages/workspace.json'] }, root)).toBe(false)
  })

  it('打开着我们的目录，但命令行不是 web profile → 不动', () => {
    expect(isBypassOrphan({ ...base, command: '/x/cli.js --profile desktop' }, root)).toBe(false)
  })

  it('根目录前缀相近但不同（…-embed 与 …-embed2）→ 不算命中', () => {
    expect(isBypassOrphan({ ...base, openPaths: [`${root}2/storages/workspace.json`] }, root)).toBe(false)
  })

  it('select 只返回命中的 pid', () => {
    const pids = selectBypassOrphans([
      base,
      { ...base, pid: 2, openPaths: ['/Users/x/.dsh/…'] },
      { ...base, pid: 3, command: '/x/cli.js --profile sdk' }
    ], root)
    expect(pids).toEqual([1])
  })
})
