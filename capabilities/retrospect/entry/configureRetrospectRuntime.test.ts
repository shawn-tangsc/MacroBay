import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import { retrospectCapabilityManifest } from '../capability.manifest'
import { RETROSPECT_B1_METHODS } from '../contracts/methods'
import { configureRetrospectRuntime } from './configureRetrospectRuntime'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fakeFetch(): typeof fetch {
  return (async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ code: '0', data: [] })
  })) as unknown as typeof fetch
}

describe('retrospect 运行时装配（B1）', () => {
  it('按 manifest ipc 注册全部 B1 方法；getState/getExchangeCatalog 可读；不写产品 id 进能力代码', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-runtime-'))
    dirs.push(dir)
    const registered = new Map<string, (payload: unknown) => unknown>()
    const vaultEntries = new Map<string, string>()
    const vault = {
      async put({ ref, value }: { ref?: string; value: string }) {
        vaultEntries.set(ref ?? 'auto', value)
        return { ref: ref ?? 'auto', hasSecret: true, preview: 'secret-set' }
      },
      async get(ref: string) { return vaultEntries.get(ref) ?? null },
      async rotate(ref: string, _owner: unknown, value: string) { vaultEntries.set(ref, value); return { ref, hasSecret: true, preview: 'secret-set' } },
      async delete(ref: string) { vaultEntries.delete(ref) },
      async exists(ref: string) { return vaultEntries.has(ref) },
      async has(ref: string) { return vaultEntries.has(ref) },
      async inspect(ref: string) {
        return vaultEntries.has(ref) ? { ref, hasSecret: true, preview: 'secret-set' } : null
      }
    }
    const ports = {
      productId: 'test-product',
      dataDir: dir,
      now: () => '2026-12-22T12:00:00.000Z',
      platformFetch: fakeFetch(),
      secretVault: vault,
      ipc: {
        register: (_productId: string, method: string, handler: (payload: unknown) => unknown) => {
          registered.set(method, handler)
        },
        emit: () => undefined
      }
    } as unknown as CapabilityRuntimePorts
    configureRetrospectRuntime(ports)
    expect([...registered.keys()].sort()).toEqual([...RETROSPECT_B1_METHODS].sort())
    expect(retrospectCapabilityManifest.ipc.map((item) => item.channel).sort()).toEqual([...RETROSPECT_B1_METHODS].sort())
    expect(retrospectCapabilityManifest.settings?.map((item) => item.id)).toEqual(['exchange-connections'])
    expect(retrospectCapabilityManifest.runtime?.configure.export).toBe('configureRetrospectRuntime')
    const state = await registered.get('retrospect.getState')!({}) as {
      slots: Array<{ exchangeId: string; status: string }>
    }
    expect(state.slots.map((slot) => [slot.exchangeId, slot.status])).toEqual([
      ['binance', 'not-configured'],
      ['okx', 'not-configured']
    ])
    const saved = await registered.get('retrospect.saveConnection')!({ exchangeId: 'binance' }) as { ok: boolean }
    expect(saved.ok).toBe(true)
    expect(existsSync(join(dir, 'retrospect', 'connections.json'))).toBe(true)
    const catalog = await registered.get('retrospect.getExchangeCatalog')!({}) as Array<{ exchangeId: string }>
    expect(catalog.map((entry) => entry.exchangeId)).toContain('bybit')
  })

  it('畸形 payload 被拒绝为具名失败，不抛出到 IPC 层', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-runtime-'))
    dirs.push(dir)
    const registered = new Map<string, (payload: unknown) => unknown>()
    configureRetrospectRuntime({
      productId: 'test-product',
      dataDir: dir,
      now: () => '2026-12-22T12:00:00.000Z',
      platformFetch: fakeFetch(),
      ipc: { register: (_p: string, method: string, handler: (payload: unknown) => unknown) => { registered.set(method, handler) }, emit: () => undefined }
    } as unknown as CapabilityRuntimePorts)
    expect(await registered.get('retrospect.saveConnection')!({ exchangeId: 42 })).toEqual({ ok: false, errorCode: 'unknown' })
    expect(await registered.get('retrospect.setCredentials')!({ connectionId: 'okx-primary', fields: 'bad' }))
      .toEqual({ ok: false, errorCode: 'unknown' })
  })

  it('getEgressIp 走可选端口 probeEgressIp，无参数、返回三态结果', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-runtime-'))
    dirs.push(dir)
    const registered = new Map<string, (payload: unknown) => unknown>()
    const probeEgressIp = async () => ({
      state: 'available' as const,
      ip: '203.0.113.42',
      family: 'ipv4' as const,
      checkedAt: '2026-12-22T12:00:00.000Z'
    })
    configureRetrospectRuntime({
      productId: 'test-product',
      dataDir: dir,
      now: () => '2026-12-22T12:00:00.000Z',
      platformFetch: fakeFetch(),
      probeEgressIp,
      ipc: { register: (_p: string, method: string, handler: (payload: unknown) => unknown) => { registered.set(method, handler) }, emit: () => undefined }
    } as unknown as CapabilityRuntimePorts)
    expect(await registered.get('retrospect.getEgressIp')!(undefined)).toEqual({
      state: 'available',
      ip: '203.0.113.42',
      family: 'ipv4',
      checkedAt: '2026-12-22T12:00:00.000Z'
    })
  })

  it('jobRuntime 存在时注册快照/交易/清理 handler 与读口；start 按当前状态同步排期（无连接时只有保留期清理）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'retrospect-runtime-'))
    dirs.push(dir)
    const registered = new Map<string, (payload: unknown) => unknown>()
    const handlers = new Map<string, unknown>()
    const schedules = new Map<string, unknown>()
    const lifecycle = configureRetrospectRuntime({
      productId: 'test-product',
      dataDir: dir,
      now: () => '2026-12-22T12:00:00.000Z',
      platformFetch: fakeFetch(),
      ipc: { register: (_p: string, method: string, handler: (payload: unknown) => unknown) => { registered.set(method, handler) }, emit: () => undefined },
      jobRuntime: {
        registerHandler: (id: string, handler: unknown) => { handlers.set(id, handler) },
        setSchedule: (definition: { id: string }) => { schedules.set(definition.id, definition) },
        removeSchedule: (id: string) => { schedules.delete(id) },
        listSchedules: () => [...schedules.values()]
      }
    } as unknown as CapabilityRuntimePorts)
    expect(handlers.has('retrospect.snapshot-refresh')).toBe(true)
    expect(handlers.has('retrospect.trade-sync')).toBe(true)
    expect(handlers.has('retrospect.trade-reconcile')).toBe(true)
    expect(handlers.has('retrospect.retention-prune')).toBe(true)
    expect(registered.has('retrospect.getPortfolioSnapshot')).toBe(true)
    expect(registered.has('retrospect.listTrades')).toBe(true)
    expect(registered.has('retrospect.getTradeDetail')).toBe(true)
    await lifecycle!.start()
    expect([...schedules.keys()]).toEqual(['retrospect.retention-prune'])
  })
})
