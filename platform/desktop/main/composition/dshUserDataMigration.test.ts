import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { migrateLegacyDshUserData } from './dshUserDataMigration'

const roots: string[] = []

function tempUserData(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-user-data-migration-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('DSH 用户数据目录迁移', () => {
  it('旧目录存在 → 复制到 agents/dsh，旧目录原样保留', () => {
    const root = tempUserData()
    const legacy = join(root, 'bypass-embed')
    mkdirSync(join(legacy, 'dsh-home', 'bot'), { recursive: true })
    writeFileSync(join(legacy, 'dsh-home', 'bot', 'state.json'), '{"bots":[]}')
    writeFileSync(join(legacy, 'dsbot-roster.json'), '{}')

    const result = migrateLegacyDshUserData({ userDataPath: root })

    expect(result.status).toBe('migrated')
    const migrated = join(root, 'agents', 'dsh')
    expect(readFileSync(join(migrated, 'dsh-home', 'bot', 'state.json'), 'utf8')).toBe('{"bots":[]}')
    expect(readFileSync(join(migrated, 'dsbot-roster.json'), 'utf8')).toBe('{}')
    expect(existsSync(join(legacy, 'dsh-home', 'bot', 'state.json'))).toBe(true)
  })

  it('新目录已存在 → 不覆盖、不合并旧目录', () => {
    const root = tempUserData()
    const legacy = join(root, 'bypass-embed')
    const current = join(root, 'agents', 'dsh')
    mkdirSync(legacy, { recursive: true })
    mkdirSync(current, { recursive: true })
    writeFileSync(join(legacy, 'old.txt'), 'old')
    writeFileSync(join(current, 'current.txt'), 'current')

    const result = migrateLegacyDshUserData({ userDataPath: root })

    expect(result.status).toBe('already-migrated')
    expect(readdirSync(current)).toEqual(['current.txt'])
    expect(readFileSync(join(current, 'current.txt'), 'utf8')).toBe('current')
  })

  it('旧目录不存在 → 什么都不建', () => {
    const root = tempUserData()

    const result = migrateLegacyDshUserData({ userDataPath: root })

    expect(result.status).toBe('none')
    expect(existsSync(join(root, 'agents'))).toBe(false)
  })

  it('复制失败 → 返回 failed 并清掉半截临时目录，旧目录完好', () => {
    const root = tempUserData()
    const legacy = join(root, 'bypass-embed')
    mkdirSync(legacy, { recursive: true })
    writeFileSync(join(legacy, 'state.json'), 'keep')

    const result = migrateLegacyDshUserData({
      userDataPath: root,
      fs: {
        cpSync: () => { throw new Error('disk full') }
      }
    })

    expect(result).toMatchObject({ status: 'failed', reason: 'disk full' })
    expect(existsSync(join(root, 'agents', 'dsh'))).toBe(false)
    expect(readdirSync(join(root, 'agents'))).toEqual([])
    expect(readFileSync(join(legacy, 'state.json'), 'utf8')).toBe('keep')
  })
})
