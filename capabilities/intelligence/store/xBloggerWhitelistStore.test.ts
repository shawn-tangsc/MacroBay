import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { XBloggerWhitelistError } from '../contracts/xBloggerWhitelist'
import { createXBloggerWhitelistStore } from './xBloggerWhitelistStore'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'x-blogger-whitelist-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const ACCOUNTS = [
  { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju' },
  { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN' }
]

describe('X 博主白名单文件存储', () => {
  it('missing → 默认语义；首次保存写完整数组（pretty JSON + 换行），读回 ok；重启/再次读取不重种默认', () => {
    const dir = tempDir()
    const file = join(dir, 'intelligence-x-bloggers-whitelist.json')
    const store = createXBloggerWhitelistStore(file, { now: () => '2026-12-27T01:00:00.000Z' })
    expect(store.readResult()).toEqual({ state: 'missing' })
    const saved = store.save({ accounts: ACCOUNTS })
    expect(saved.updatedAt).toBe('2026-12-27T01:00:00.000Z')
    expect(saved.accounts).toEqual([
      { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', tier: 'kol' },
      { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', tier: 'kol' }
    ])
    const raw = readFileSync(file, 'utf8')
    expect(raw.endsWith('\n')).toBe(true)
    expect(JSON.parse(raw)).toMatchObject({ schemaVersion: 1, updatedAt: '2026-12-27T01:00:00.000Z' })
    expect(store.readResult()).toMatchObject({ state: 'ok', updatedAt: '2026-12-27T01:00:00.000Z' })

    // 删掉默认条目后保存：新 store 读回仍是用户那份，不因文件存在/升级重种默认。
    store.save({ accounts: [ACCOUNTS[1]!] })
    const reopened = createXBloggerWhitelistStore(file)
    const read = reopened.readResult()
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.accounts.map((account) => account.handle)).toEqual(['EmberCN'])
  })

  it('保存非法整份拒绝且旧文件不变；读失败（损坏）留 corrupt 证据、拒绝覆盖', () => {
    const dir = tempDir()
    const file = join(dir, 'whitelist.json')
    const store = createXBloggerWhitelistStore(file, { now: () => '2026-12-27T01:00:00.000Z' })
    store.save({ accounts: ACCOUNTS })
    const before = readFileSync(file, 'utf8')
    const expectCode = (input: unknown, code: string): void => {
      try {
        store.save({ accounts: input as never })
        throw new Error('expected throw')
      } catch (error) {
        expect(error).toBeInstanceOf(XBloggerWhitelistError)
        expect((error as XBloggerWhitelistError).code).toBe(code)
      }
    }
    expectCode([], 'too-few')
    expectCode([{ restId: '1', handle: 'bad name' }], 'invalid-handle')
    expectCode([{ restId: '1', handle: 'a' }, { restId: '1', handle: 'b' }], 'duplicate-rest-id')
    expect(readFileSync(file, 'utf8')).toBe(before)

    writeFileSync(file, '{not json', 'utf8')
    const broken = createXBloggerWhitelistStore(file)
    expect(broken.readResult()).toMatchObject({ state: 'error', reason: 'invalid-json' })
    expect(readdirSync(dir).some((name) => name.startsWith('whitelist.json.corrupt-'))).toBe(true)
    expect(() => broken.save({ accounts: ACCOUNTS })).toThrow(/x-blogger-whitelist-read-failed/)
    expect(readFileSync(file, 'utf8')).toBe('{not json')
  })

  it('文件内 0 条/坏形状/未来 schema → error 并留证，不当作合法空名单', () => {
    const dir = tempDir()
    const file = join(dir, 'whitelist.json')
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, accounts: [], updatedAt: 't' }), 'utf8')
    expect(createXBloggerWhitelistStore(file).readResult()).toMatchObject({ state: 'error', reason: 'invalid-shape' })
    writeFileSync(file, JSON.stringify({ schemaVersion: 2, accounts: ACCOUNTS, updatedAt: 't' }), 'utf8')
    expect(createXBloggerWhitelistStore(file).readResult()).toMatchObject({ state: 'error', reason: 'unsupported-schema' })
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, accounts: [{ restId: '1', handle: 'a', label: 'x'.repeat(81) }], updatedAt: 't' }), 'utf8')
    expect(createXBloggerWhitelistStore(file).readResult()).toMatchObject({ state: 'error', reason: 'invalid-shape' })
    expect(readdirSync(dir).filter((name) => name.includes('.corrupt-')).length).toBeGreaterThan(0)
  })

  it('写盘失败抛 save-failed，旧文件不变', () => {
    const dir = tempDir()
    const file = join(dir, 'whitelist.json')
    const store = createXBloggerWhitelistStore(file, { now: () => '2026-12-27T01:00:00.000Z' })
    store.save({ accounts: ACCOUNTS })
    const before = readFileSync(file, 'utf8')
    chmodSync(dir, 0o555)
    try {
      expect(() => store.save({ accounts: [ACCOUNTS[1]!] })).toThrow(/x-blogger-whitelist-save-failed/)
    } finally {
      chmodSync(dir, 0o755)
    }
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(existsSync(file)).toBe(true)
  })

  it('description：可保存/读回；旧文件无 description 照常可读（不编造）；超过 20 条可保存', () => {
    const dir = tempDir()
    const file = join(dir, 'whitelist.json')
    const store = createXBloggerWhitelistStore(file, { now: () => '2026-12-27T01:00:00.000Z' })
    store.save({ accounts: [
      { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', description: 'CryptoQuant 创始人兼 CEO' },
      ...Array.from({ length: 27 }, (_, index) => ({ restId: String(index + 1000), handle: `user_${index}`, label: `User ${index}` }))
    ] })
    const read = store.readResult()
    expect(read.state).toBe('ok')
    if (read.state !== 'ok') return
    expect(read.accounts).toHaveLength(28)
    expect(read.accounts[0]).toMatchObject({ handle: 'ki_young_ju', description: 'CryptoQuant 创始人兼 CEO' })
    expect(read.accounts[1]?.description).toBeUndefined()

    // 旧格式文件（无 description）照常读，不编造：
    writeFileSync(file, JSON.stringify({
      schemaVersion: 1,
      accounts: [{ restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', tier: 'kol' }],
      updatedAt: 't'
    }), 'utf8')
    const old = createXBloggerWhitelistStore(file).readResult()
    expect(old.state).toBe('ok')
    if (old.state !== 'ok') return
    expect(old.accounts[0]).toEqual({ restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', tier: 'kol' })
  })
})
