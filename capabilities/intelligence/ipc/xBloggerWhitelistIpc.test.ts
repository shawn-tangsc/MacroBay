import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { INTELLIGENCE_IPC_CHANNELS } from '../contracts/intelligenceIpcMethods'
import { xBloggerWhitelistPolicy } from '../contracts/xBloggerWhitelist'
import { createXBloggerWhitelistStore } from '../store/xBloggerWhitelistStore'
import { registerIntelligenceIpc } from './registerIntelligenceIpc'

const DEFAULTS = [
  { restId: '302505363', handle: 'ki_young_ju', label: 'Ki Young Ju', tier: 'kol' as const },
  { restId: '1499656309565657089', handle: 'EmberCN', label: 'EmberCN', tier: 'kol' as const }
]
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function setup(overrides: Readonly<Record<string, unknown>> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'xwl-ipc-'))
  dirs.push(dir)
  const file = join(dir, xBloggerWhitelistPolicy.fileName)
  const store = createXBloggerWhitelistStore(file, { now: () => '2026-12-27T01:00:00.000Z' })
  const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
  const resolveCalls: string[] = []
  registerIntelligenceIpc(
    ((_productId: string, channel: string, handler: (payload?: unknown) => Promise<unknown>) => {
      handlers.set(channel, handler)
    }) as never,
    'test-product',
    {
      service: () => ({} as never),
      xBloggerWhitelist: {
        readResult: () => store.readResult(),
        defaults: () => DEFAULTS,
        resolve: async (handle: string) => {
          resolveCalls.push(handle)
          return { state: 'ok' as const, account: { restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', tier: 'kol' as const } }
        },
        save: (accounts: readonly unknown[]) => store.save({ accounts }),
        ...overrides
      }
    }
  )
  const call = async (channel: string, payload?: unknown): Promise<unknown> => {
    const handler = handlers.get(channel)
    if (handler === undefined) throw new Error(`missing handler: ${channel}`)
    return await handler(payload)
  }
  return { dir, file, store, call, resolveCalls }
}

describe('X 博主白名单 IPC（get / resolve / save）', () => {
  it('无文件 get 返回默认 8（isDefault=true + defaults）；resolve 只解析、不写文件；save 原子写后返回有效名单', async () => {
    const { call, file, resolveCalls } = setup()
    await expect(call(INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist)).resolves.toEqual({
      accounts: DEFAULTS, isDefault: true, defaults: DEFAULTS
    })
    await expect(call(INTELLIGENCE_IPC_CHANNELS.resolveXBloggerAccount, { handle: ' @thankUcrypto ' }))
      .resolves.toEqual({
        state: 'ok',
        account: { restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', tier: 'kol' }
      })
    expect(resolveCalls).toEqual(['thankUcrypto'])

    const saved = await call(INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist, {
      accounts: [{ restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本' }]
    })
    expect(saved).toMatchObject({
      accounts: [{ restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', tier: 'kol' }],
      isDefault: false, updatedAt: '2026-12-27T01:00:00.000Z', defaults: DEFAULTS
    })
    await expect(call(INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist)).resolves.toMatchObject({
      isDefault: false,
      accounts: [{ restId: '705564530936418304', handle: 'thankUcrypto', label: '熬鹰资本', tier: 'kol' }],
      defaults: DEFAULTS
    })
    expect(file).toBeTruthy()
  })

  it('校验失败整份拒绝（旧文件不变）；读失败 get 抛具名错误，不返回默认 8', async () => {
    const { call, file, store } = setup()
    store.save({ accounts: DEFAULTS })
    await expect(call(INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist, { accounts: [] })).rejects.toThrow(/x-blogger-whitelist-too-few/)
    await expect(call(INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist, { accounts: [{ restId: '1', handle: 'bad name' }] })).rejects.toThrow(/x-blogger-whitelist-invalid-handle/)
    await expect(call(INTELLIGENCE_IPC_CHANNELS.resolveXBloggerAccount, { handle: 'bad name' })).rejects.toThrow(/x-blogger-whitelist-invalid-handle/)
    await expect(call(INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist, null)).rejects.toThrow(/x-blogger-whitelist-invalid-shape/)
    await expect(call(INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist)).resolves.toMatchObject({ isDefault: false })

    writeFileSync(file, '{bad', 'utf8')
    await expect(call(INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist)).rejects.toThrow(/X blogger whitelist could not be read \(invalid-json\)/)
  })

  it('保存读回复核不一致 → save-verify-failed；端口缺失 → unavailable', async () => {
    let read = { state: 'ok' as const, accounts: DEFAULTS, updatedAt: 't1' }
    const handlers = new Map<string, (payload?: unknown) => Promise<unknown>>()
    registerIntelligenceIpc(
      ((_productId: string, channel: string, handler: (payload?: unknown) => Promise<unknown>) => {
        handlers.set(channel, handler)
      }) as never,
      'test-product',
      {
        service: () => ({} as never),
        xBloggerWhitelist: {
          readResult: () => read,
          defaults: () => DEFAULTS,
          resolve: async () => ({ state: 'unavailable' as const }),
          save: () => ({ accounts: DEFAULTS, updatedAt: 't1' })
        }
      }
    )
    read = { state: 'ok', accounts: DEFAULTS, updatedAt: 't2' }
    await expect(handlers.get(INTELLIGENCE_IPC_CHANNELS.saveXBloggerWhitelist)!({ accounts: DEFAULTS })).rejects.toThrow(/x-blogger-whitelist-save-verify-failed/)

    const handlers2 = new Map<string, (payload?: unknown) => Promise<unknown>>()
    registerIntelligenceIpc(
      ((_productId: string, channel: string, handler: (payload?: unknown) => Promise<unknown>) => {
        handlers2.set(channel, handler)
      }) as never,
      'test-product',
      { service: () => ({} as never) }
    )
    await expect(handlers2.get(INTELLIGENCE_IPC_CHANNELS.getXBloggerWhitelist)!()).rejects.toThrow(/X blogger whitelist is unavailable/)
  })
})
