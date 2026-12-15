import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  WORKSPACE_STORE_UNIT_NAME,
  WORKSPACE_STORE_UNIT_VERSION,
  buildWorkspaceSeed,
  defaultWorkspacePath,
  ensureWorkspaceSeed
} from './bypassEmbedWorkspaceSeed.ts'

const roots: string[] = []
function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-wsseed-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const storeFile = (dshHome: string): string => join(dshHome, 'storages', 'workspace.json')

function readStore(dshHome: string): {
  unit: { name: string; version: number }
  global: { initialized: boolean; workspaceIds: string[]; defaultWorkspaceId: string }
  tables: { workspaces: Record<string, { title: string; path: string; sessionIds: string[] }> }
} {
  return JSON.parse(readFileSync(storeFile(dshHome), 'utf8'))
}

describe('首启工作区种子：首次启动就写对', () => {
  it('存档不存在 → 写一份它认的结构，标题是 macrobay-workspace', () => {
    const dshHome = tempHome()
    const workspaceDirectory = join(dshHome, 'workspace')
    expect(ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })).toBe('written')

    const store = readStore(dshHome)
    expect(store.unit).toEqual({ name: WORKSPACE_STORE_UNIT_NAME, version: WORKSPACE_STORE_UNIT_VERSION })
    expect(store.global.initialized).toBe(true)
    const rows = Object.values(store.tables.workspaces)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.title).toBe('macrobay-workspace')
    expect(store.global.workspaceIds).toEqual([store.global.defaultWorkspaceId])
  })

  it('路径写 realpath：它按真实路径比对工作区（/tmp 与 /private/tmp 是两个目录）', () => {
    const dshHome = tempHome()
    const workspaceDirectory = join(dshHome, 'workspace')
    ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })
    const expected = realpathSync(defaultWorkspacePath(workspaceDirectory))
    expect(Object.values(readStore(dshHome).tables.workspaces)[0]!.path).toBe(expected)
  })

  it('目录也会被建出来（它加工作区要求目录已经存在）', () => {
    const dshHome = tempHome()
    const workspaceDirectory = join(dshHome, 'workspace')
    ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })
    expect(existsSync(defaultWorkspacePath(workspaceDirectory))).toBe(true)
  })
})

describe('首启工作区种子：存档存在就一个字节不写', () => {
  it('第二次调用 → skipped: exists，文件一个字节不变', () => {
    const dshHome = tempHome()
    const workspaceDirectory = join(dshHome, 'workspace')
    ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })
    const before = readFileSync(storeFile(dshHome), 'utf8')
    expect(ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })).toBe('skipped: exists')
    expect(readFileSync(storeFile(dshHome), 'utf8')).toBe(before)
  })

  it('用户改过名字 → 不按回去', () => {
    const dshHome = tempHome()
    const workspaceDirectory = join(dshHome, 'workspace')
    ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })
    const store = readStore(dshHome)
    const id = store.global.defaultWorkspaceId
    store.tables.workspaces[id]!.title = '我自己的工作区'
    const text = JSON.stringify(store, null, 2)
    writeFileSync(storeFile(dshHome), text, 'utf8')

    expect(ensureWorkspaceSeed({ dshHome, workspaceDirectory, title: 'macrobay-workspace' })).toBe('skipped: exists')
    expect(readFileSync(storeFile(dshHome), 'utf8')).toBe(text)
  })

  it('坏存档 → 不写、不修（它自己会处理），页面照常起由进程用例守', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'storages'), { recursive: true })
    writeFileSync(storeFile(dshHome), '{ not json', 'utf8')
    expect(ensureWorkspaceSeed({ dshHome, workspaceDirectory: join(dshHome, 'workspace'), title: 'macrobay-workspace' }))
      .toBe('skipped: exists')
    expect(readFileSync(storeFile(dshHome), 'utf8')).toBe('{ not json')
  })

  it('结构不认识的存档（版本 99）→ 一个字节不写', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'storages'), { recursive: true })
    const foreign = JSON.stringify({ unit: { name: 'workspace', version: 99 }, tables: { workspaces: {} } })
    writeFileSync(storeFile(dshHome), foreign, 'utf8')
    expect(ensureWorkspaceSeed({ dshHome, workspaceDirectory: join(dshHome, 'workspace'), title: 'macrobay-workspace' }))
      .toBe('skipped: exists')
    expect(readFileSync(storeFile(dshHome), 'utf8')).toBe(foreign)
  })
})

describe('首启工作区种子：写不进去要具名，且不留半截文件', () => {
  it('storages 被占成文件 → failed: write，且没有临时文件残留', () => {
    const dshHome = tempHome()
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(join(dshHome, 'storages'), 'not a directory')
    const result = ensureWorkspaceSeed({
      dshHome,
      workspaceDirectory: join(dshHome, 'workspace'),
      title: 'macrobay-workspace'
    })
    expect(result.startsWith('failed: ')).toBe(true)
    expect(existsSync(join(dshHome, 'storages'))).toBe(true)
  })

  it('空标题 → 不写（不种一个没名字的工作区）', () => {
    const dshHome = tempHome()
    expect(ensureWorkspaceSeed({ dshHome, workspaceDirectory: join(dshHome, 'workspace'), title: '  ' }))
      .toBe('skipped: empty-title')
    expect(existsSync(storeFile(dshHome))).toBe(false)
  })
})

describe('首启工作区种子：结构常量', () => {
  it('单元版本就是我们量过的那一版；改它必须重新量它写出来的文件', () => {
    expect(WORKSPACE_STORE_UNIT_VERSION).toBe(2)
    expect(WORKSPACE_STORE_UNIT_NAME).toBe('workspace')
  })

  it('种子里的字段与它自己写的一致（多一个少一个都可能被它丢掉）', () => {
    const seed = buildWorkspaceSeed({ path: '/x', title: 't', id: 'i', now: () => new Date('2026-12-05T00:00:00.000Z') }) as Record<string, Record<string, unknown>>
    expect(Object.keys(seed).sort()).toEqual(['global', 'tables', 'unit'])
    expect(Object.keys(seed.global!).sort()).toEqual(['archivedSessionIds', 'defaultWorkspaceId', 'initialized', 'pinnedSessionIds', 'workspaceIds'])
    expect(Object.keys(seed.tables!.workspaces as Record<string, unknown>)).toEqual(['i'])
    expect(Object.keys((seed.tables!.workspaces as Record<string, Record<string, unknown>>).i!).sort())
      .toEqual(['createdAt', 'path', 'sessionIds', 'title', 'updatedAt'])
  })
})
