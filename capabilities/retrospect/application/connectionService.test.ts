import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  SecretVaultError,
  type SecretMetadata,
  type SecretOwnerScope,
  type SecretRef,
  type SecretVault
} from '@platform/secrets/secretVaultTypes'

import type { ExchangeCatalogEntry } from '../contracts/exchangeCatalog'
import type { EgressIpResult } from '../contracts/egressIp'
import { exchangeCatalog } from '../sources/exchanges/catalog'
import { createRetrospectService } from './connectionService'

const dirs: string[] = []
function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'retrospect-b1-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Stored = { value: string; revision: number; createdAt: string; updatedAt: string; owner: string; ref: string }

function createMemoryVault(options: Readonly<{ unavailable?: boolean }> = {}): SecretVault & {
  entries: Map<string, Stored>
} {
  const entries = new Map<string, Stored>()
  const keyOf = (owner: SecretOwnerScope, ref: SecretRef): string =>
    `${owner.ownerType}:${owner.ownerId}:${owner.namespace}:${ref}`
  const assertAvailable = (): void => {
    if (options.unavailable === true) throw new SecretVaultError('secret-vault-unavailable')
  }
  const metadataOf = (entry: Stored): SecretMetadata => ({
    ref: entry.ref,
    owner: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
    revision: entry.revision,
    hasSecret: true,
    preview: 'secret-set',
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt
  })
  return {
    entries,
    async put({ owner, ref, value }) {
      assertAvailable()
      const key = keyOf(owner, ref ?? 'auto')
      if (entries.has(key)) throw new SecretVaultError('secret-vault-ref-conflict')
      const now = new Date().toISOString()
      entries.set(key, { value, revision: 1, createdAt: now, updatedAt: now, owner: owner.ownerId, ref: ref ?? 'auto' })
      return metadataOf(entries.get(key)!)
    },
    async get(ref, owner) {
      assertAvailable()
      return entries.get(keyOf(owner, ref))?.value ?? null
    },
    async rotate(ref, owner, value) {
      assertAvailable()
      const key = keyOf(owner, ref)
      const existing = entries.get(key)
      if (existing === undefined) throw new SecretVaultError('secret-vault-secret-not-found')
      const updated: Stored = { ...existing, value, revision: existing.revision + 1, updatedAt: new Date().toISOString() }
      entries.set(key, updated)
      return metadataOf(updated)
    },
    async delete(ref, owner) {
      assertAvailable()
      entries.delete(keyOf(owner, ref))
    },
    async exists(ref, owner) {
      assertAvailable()
      return entries.has(keyOf(owner, ref))
    },
    async has(ref, owner) {
      assertAvailable()
      return entries.has(keyOf(owner, ref))
    },
    async inspect(ref, owner) {
      assertAvailable()
      const entry = entries.get(keyOf(owner, ref))
      return entry === undefined ? null : metadataOf(entry)
    }
  }
}

const OKX_FIELDS = { apiKey: 'okx-key-plain', apiSecret: 'okx-secret-plain', passphrase: 'okx-passphrase-plain' }
const BINANCE_FIELDS = { apiKey: 'binance-key-plain', apiSecret: 'binance-secret-plain' }

function okxFetch(overrides: Readonly<Record<string, () => Response>> = {}): Readonly<{ fetchImpl: typeof fetch; urls: string[] }> {
  const urls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    urls.push(url)
    const parsed = new URL(url)
    const key = `${parsed.pathname}?${parsed.searchParams.get('instType') ?? ''}`
    const override = overrides[key] ?? overrides[parsed.pathname]
    if (override !== undefined) return override()
    if (parsed.pathname === '/api/v5/account/config') {
      return new Response(JSON.stringify({ code: '0', data: [{ perm: 'read_only' }] }), { status: 200 })
    }
    return new Response(JSON.stringify({ code: '0', data: [] }), { status: 200 })
  }) as typeof fetch
  return { fetchImpl, urls }
}

function binanceFetch(overrides: Readonly<Record<string, () => Response>> = {}): Readonly<{ fetchImpl: typeof fetch; urls: string[] }> {
  const urls: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    urls.push(url)
    const parsed = new URL(url)
    const override = overrides[parsed.pathname]
    if (override !== undefined) return override()
    return new Response(JSON.stringify({ balances: [], assets: [], positions: [] }), { status: 200 })
  }) as typeof fetch
  return { fetchImpl, urls }
}

describe('retrospect 连接服务（B1）', () => {
  it('初始态：两条已接入都有槽位、未配置，默认均衡、权限未校验；目录视图可序列化且待接入无配置面', async () => {
    const dir = tmpDir()
    const service = createRetrospectService({ dataDir: dir, secretVault: createMemoryVault(), fetch: okxFetch().fetchImpl })
    const state = await service.getState()
    expect(state.syncDefaults.policy).toBe('balanced')
    expect(state.slots.map((slot) => [slot.exchangeId, slot.status, slot.connectionId, slot.effectivePolicy])).toEqual([
      ['binance', 'not-configured', null, 'balanced'],
      ['okx', 'not-configured', null, 'balanced']
    ])
    for (const slot of state.slots) {
      expect(slot.hasCredentials).toBe(false)
      expect(slot.permissions.map((item) => item.status)).toEqual(['unchecked', 'unchecked', 'unchecked', 'unchecked', 'unchecked'])
      expect(slot.credentialFields.every((field) => field.filled === false && field.preview === null)).toBe(true)
    }
    const catalog = await service.getExchangeCatalog()
    expect(() => JSON.stringify(catalog)).not.toThrow()
    const pending = catalog.find((entry) => entry.exchangeId === 'bybit') as unknown as Record<string, unknown>
    expect(pending.listCategory).toBe('pending')
    for (const key of ['definition', 'credentialFields', 'permissionChecks', 'endpoints', 'buildRequest']) {
      expect(Object.prototype.hasOwnProperty.call(pending, key), key).toBe(false)
    }
    const okx = catalog.find((entry) => entry.exchangeId === 'okx')
    expect(okx?.listCategory).toBe('implemented')
    expect(okx !== undefined && 'credentialFields' in okx ? okx.credentialFields.map((field) => field.id) : []).toEqual([
      'apiKey', 'apiSecret', 'passphrase'
    ])
  })

  it('pending 交易所不能保存/测试；每条连接最多一条、总共两条；连接名与 id 稳定', async () => {
    const dir = tmpDir()
    const service = createRetrospectService({ dataDir: dir, secretVault: createMemoryVault(), fetch: okxFetch().fetchImpl })
    expect(await service.saveConnection({ exchangeId: 'bybit' })).toEqual({ ok: false, errorCode: 'exchange-not-implemented' })
    expect(await service.testConnection({ exchangeId: 'bitget', fields: { apiKey: 'a', apiSecret: 'b' } }))
      .toEqual({ ok: false, errorCode: 'exchange-not-implemented' })

    const saved = await service.saveConnection({ exchangeId: 'binance' })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const binanceSlot = saved.value.slots.find((slot) => slot.exchangeId === 'binance')!
    expect(binanceSlot.connectionId).toBe('binance-primary')
    expect(binanceSlot.status).toBe('not-configured')
    const again = await service.saveConnection({ exchangeId: 'binance', displayName: '主账户' })
    expect(again.ok && again.value.slots.filter((slot) => slot.exchangeId === 'binance')).toHaveLength(1)
    const second = await service.saveConnection({ exchangeId: 'okx' })
    expect(second.ok).toBe(true)

    const thirdExchange = {
      ...exchangeCatalog[0]!,
      exchangeId: 'vendor-a',
      displayName: { 'zh-CN': '甲所', 'en-US': 'Vendor A' },
      order: 30,
      definition: { ...(exchangeCatalog[0] as Extract<ExchangeCatalogEntry, { listCategory: 'implemented' }>).definition, exchangeId: 'vendor-a' }
    } as ExchangeCatalogEntry
    const limited = createRetrospectService({
      dataDir: dir,
      secretVault: createMemoryVault(),
      fetch: okxFetch().fetchImpl,
      catalog: [...exchangeCatalog, thirdExchange]
    })
    expect(await limited.saveConnection({ exchangeId: 'vendor-a' })).toEqual({ ok: false, errorCode: 'connection-limit-reached' })
  })

  it('必填字段缺一不能测试或保存并指出缺哪个；草稿测试通过→保存→启用，状态/掩码/文件 0 明文', async () => {
    const dir = tmpDir()
    const vault = createMemoryVault()
    const fetch = okxFetch()
    const service = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: fetch.fetchImpl })
    const missing = await service.testConnection({ exchangeId: 'okx', fields: { apiKey: 'k', apiSecret: 's' } })
    expect(missing).toEqual({ ok: false, errorCode: 'missing-field', missingFields: ['passphrase'] })
    expect(fetch.urls).toHaveLength(0)

    await service.saveConnection({ exchangeId: 'okx' })
    const missingSave = await service.setCredentials({ connectionId: 'okx-primary', fields: { apiKey: 'k', apiSecret: 's' } })
    expect(missingSave).toEqual({ ok: false, errorCode: 'missing-field', missingFields: ['passphrase'] })

    const tested = await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    expect(tested.ok).toBe(true)
    if (!tested.ok) return
    expect(tested.value).toMatchObject({ exchangeId: 'okx', passed: true, failureCode: null, canSave: true, persisted: false })
    expect(tested.value.permissions.map((item) => item.status)).toEqual(['available', 'available', 'available', 'available', 'available'])
    expect(fetch.urls).toHaveLength(7)
    const stillEmpty = await service.getState()
    expect(stillEmpty.slots.find((slot) => slot.exchangeId === 'okx')?.status).toBe('not-configured')

    const saved = await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    expect(saved.ok).toBe(true)
    if (!saved.ok) return
    const okxSlot = saved.value.slots.find((slot) => slot.exchangeId === 'okx')!
    expect(okxSlot).toMatchObject({
      connectionId: 'okx-primary', status: 'disabled', enabled: false, hasCredentials: true, failureCode: null
    })
    expect(okxSlot.permissions.every((item) => item.status === 'available')).toBe(true)
    expect(okxSlot.credentialFields.every((field) => field.filled && field.preview === '••••••••')).toBe(true)
    const stateJson = JSON.stringify(saved.value)
    for (const secret of Object.values(OKX_FIELDS)) expect(stateJson).not.toContain(secret)
    const files = readdirSync(dir)
    expect(files.filter((name) => !name.startsWith('retrospect.sqlite')).sort())
      .toEqual(['connections.json', 'health.json'])
    for (const file of files) {
      const raw = readFileSync(join(dir, file), 'utf8')
      for (const secret of Object.values(OKX_FIELDS)) expect(raw).not.toContain(secret)
    }
    // 凭据只进平台 vault，且是平台所有权下的能力命名空间
    expect([...vault.entries.keys()].every((key) => key.startsWith('platform:retrospect:exchange-credentials:exchange-okx-primary-'))).toBe(true)
    expect(vault.entries.size).toBe(3)

    const enabled = await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    expect(enabled.ok).toBe(true)
    if (enabled.ok) {
      expect(enabled.value.slots.find((slot) => slot.exchangeId === 'okx')).toMatchObject({ status: 'ready', enabled: true })
      expect(enabled.value.slots.find((slot) => slot.exchangeId === 'binance')).toMatchObject({ status: 'not-configured', enabled: false })
    }
    const tradeOn = await service.setTradeSyncEnabled({ connectionId: 'okx-primary', enabled: true })
    expect(tradeOn.ok && tradeOn.value.slots.find((slot) => slot.exchangeId === 'okx')?.tradeSyncEnabled).toBe(true)
  })

  it('全局默认与单连接覆盖：改全局只影响跟随全局的连接', async () => {
    const dir = tmpDir()
    const service = createRetrospectService({ dataDir: dir, secretVault: createMemoryVault(), fetch: okxFetch().fetchImpl })
    await service.saveConnection({ exchangeId: 'binance' })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.setSyncPolicy({ connectionId: 'okx-primary', policy: 'realtime' })
    const updated = await service.setSyncPolicy({ policy: 'manual' })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    expect(updated.value.syncDefaults.policy).toBe('manual')
    expect(updated.value.slots.find((slot) => slot.exchangeId === 'binance')).toMatchObject({
      syncPolicy: null, effectivePolicy: 'manual'
    })
    expect(updated.value.slots.find((slot) => slot.exchangeId === 'okx')).toMatchObject({
      syncPolicy: 'realtime', effectivePolicy: 'realtime'
    })
    const backToFollow = await service.setSyncPolicy({ connectionId: 'okx-primary', policy: null })
    expect(backToFollow.ok && backToFollow.value.slots.find((slot) => slot.exchangeId === 'okx')?.effectivePolicy).toBe('manual')
    expect(await service.setSyncPolicy({ policy: null })).toEqual({ ok: false, errorCode: 'invalid-sync-policy' })
    expect(await service.setSyncPolicy({ policy: 'hourly' as never })).toEqual({ ok: false, errorCode: 'invalid-sync-policy' })
  })

  it('凭据变更作废旧测试、未校验不能启用；缺权限可保存但不得启用；无效凭证不可保存', async () => {
    const dir = tmpDir()
    const vault = createMemoryVault()
    const fetch = okxFetch()
    const service = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: fetch.fetchImpl })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    const untested = await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    expect(untested).toEqual({ ok: false, errorCode: 'not-ready' })

    // 草稿测试后改任一字段再保存：测试作废
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    const changed = { ...OKX_FIELDS, passphrase: 'another-pass' }
    const savedChanged = await service.setCredentials({ connectionId: 'okx-primary', fields: changed })
    expect(savedChanged.ok).toBe(true)
    if (savedChanged.ok) {
      const slot = savedChanged.value.slots.find((item) => item.exchangeId === 'okx')!
      expect(slot.status).toBe('disabled')
      expect(slot.permissions.every((item) => item.status === 'unchecked')).toBe(true)
    }

    // 已保存凭据的重新测试：缺权限（部分通过）可保存但不得启用
    const partialFetch = okxFetch({
      '/api/v5/trade/fills-history?SPOT': () => new Response(JSON.stringify({ code: '50109', msg: 'permission denied' }), { status: 403 })
    })
    const partialService = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: partialFetch.fetchImpl })
    const partial = await partialService.testConnection({ connectionId: 'okx-primary' })
    expect(partial.ok).toBe(true)
    if (!partial.ok) return
    expect(partial.value).toMatchObject({ passed: false, failureCode: 'permission-insufficient', canSave: true, persisted: true })
    const state = await partialService.getState()
    const failedSlot = state.slots.find((slot) => slot.exchangeId === 'okx')!
    expect(failedSlot.status).toBe('failed')
    expect(failedSlot.failureCode).toBe('permission-insufficient')
    expect(failedSlot.permissions.find((item) => item.id === 'spot-fills')?.status).toBe('missing-permission')
    expect(await partialService.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true }))
      .toEqual({ ok: false, errorCode: 'permission-insufficient' })

    // 无效凭证：不可保存、状态失败
    const invalidFetch = okxFetch({
      '/api/v5/account/config': () => new Response(JSON.stringify({ code: '50111', msg: 'Invalid OK-ACCESS-KEY' }), { status: 401 })
    })
    const invalidService = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: invalidFetch.fetchImpl })
    const invalid = await invalidService.testConnection({ connectionId: 'okx-primary' })
    expect(invalid.ok).toBe(true)
    if (invalid.ok) expect(invalid.value).toMatchObject({ failureCode: 'invalid-credentials', canSave: false })
    const invalidState = await invalidService.getState()
    expect(invalidState.slots.find((slot) => slot.exchangeId === 'okx')).toMatchObject({
      status: 'failed', failureCode: 'invalid-credentials'
    })
  })

  it('带写权限 Key 持续警示但不拦保存/启用；清除凭证只删该连接、停用、回未配置、另一条不受影响', async () => {
    const dir = tmpDir()
    const vault = createMemoryVault()
    const writeKeyFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/api/v5/account/config')) {
        return new Response(JSON.stringify({ code: '0', data: [{ perm: 'read_only,trade,withdraw' }] }), { status: 200 })
      }
      return new Response(JSON.stringify({ code: '0', data: [] }), { status: 200 })
    }) as typeof fetch
    const service = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: writeKeyFetch })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.saveConnection({ exchangeId: 'binance' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.testConnection({ exchangeId: 'binance', fields: BINANCE_FIELDS })
    await service.setCredentials({ connectionId: 'binance-primary', fields: BINANCE_FIELDS })
    const enabled = await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    expect(enabled.ok).toBe(true)
    if (!enabled.ok) return
    const okxSlot = enabled.value.slots.find((slot) => slot.exchangeId === 'okx')!
    expect(okxSlot.status).toBe('ready')
    expect(okxSlot.writeFlags).toEqual(['trade', 'withdraw'])

    const cleared = await service.clearCredentials({ connectionId: 'okx-primary' })
    expect(cleared.ok).toBe(true)
    if (!cleared.ok) return
    const okx = cleared.value.slots.find((slot) => slot.exchangeId === 'okx')!
    expect(okx).toMatchObject({
      connectionId: 'okx-primary', status: 'not-configured', enabled: false, hasCredentials: false, tradeSyncEnabled: false
    })
    expect(okx.permissions.every((item) => item.status === 'unchecked')).toBe(true)
    expect(okx.credentialFields.every((field) => field.filled === false)).toBe(true)
    expect([...vault.entries.keys()].some((key) => key.includes('okx-primary'))).toBe(false)
    const binance = cleared.value.slots.find((slot) => slot.exchangeId === 'binance')!
    expect(binance.hasCredentials).toBe(true)
    expect(binance.status).toBe('disabled')
    expect(binance.permissions.every((item) => item.status === 'available')).toBe(true)
    expect(await service.revealCredential({ connectionId: 'okx-primary', fieldId: 'passphrase' }))
      .toEqual({ ok: false, errorCode: 'missing-field' })
    expect(await service.revealCredential({ connectionId: 'binance-primary', fieldId: 'apiKey' }))
      .toEqual({ ok: true, value: { value: 'binance-key-plain' } })
  })

  it('vault 不可用是具名错误、不落明文兜底；损坏的 connections.json 留 .corrupt 副本并失败', async () => {
    const dir = tmpDir()
    const vaultOptions: { unavailable?: boolean } = {}
    const vault = createMemoryVault(vaultOptions)
    const service = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: okxFetch().fetchImpl })
    await service.saveConnection({ exchangeId: 'okx' })
    vaultOptions.unavailable = true
    expect(await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS }))
      .toEqual({ ok: false, errorCode: 'secret-vault-unavailable' })
    expect(await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS }))
      .toEqual({ ok: false, errorCode: 'secret-vault-unavailable' })
    expect(await service.clearCredentials({ connectionId: 'okx-primary' }))
      .toEqual({ ok: false, errorCode: 'secret-vault-unavailable' })
    await expect(service.getState()).rejects.toThrow()
    vaultOptions.unavailable = false

    const noVault = createRetrospectService({ dataDir: dir, fetch: okxFetch().fetchImpl })
    expect(await noVault.testConnection({ exchangeId: 'binance', fields: BINANCE_FIELDS }))
      .toEqual({ ok: false, errorCode: 'secret-vault-unavailable' })

    writeFileSync(join(dir, 'connections.json'), '{bad json', 'utf8')
    await expect(service.getState()).rejects.toThrow()
    expect(existsSync(join(dir, 'connections.json'))).toBe(true)
    expect(readdirSync(dir).some((name) => name.includes('.corrupt-'))).toBe(true)
  })

  it('已保存凭据但 vault 读取失败：getState 进错误态，不把连接画成「未配置」', async () => {
    const dir = tmpDir()
    const vaultOptions: { unavailable?: boolean } = {}
    const vault = createMemoryVault(vaultOptions)
    const service = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: okxFetch().fetchImpl })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    const before = await service.getState()
    expect(before.slots.find((slot) => slot.exchangeId === 'okx')?.hasCredentials).toBe(true)
    vaultOptions.unavailable = true
    await expect(service.getState()).rejects.toThrow()
  })

  it('binance 连接独立：一条测试失败/清除不影响另一条', async () => {
    const dir = tmpDir()
    const vault = createMemoryVault()
    const fetch = binanceFetch()
    const service = createRetrospectService({ dataDir: dir, secretVault: vault, fetch: fetch.fetchImpl })
    await service.saveConnection({ exchangeId: 'binance' })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'binance', fields: BINANCE_FIELDS })
    await service.setCredentials({ connectionId: 'binance-primary', fields: BINANCE_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'binance-primary', enabled: true })
    const state = await service.getState()
    expect(state.slots.find((slot) => slot.exchangeId === 'binance')).toMatchObject({ status: 'ready', enabled: true })
    expect(state.slots.find((slot) => slot.exchangeId === 'okx')).toMatchObject({ status: 'not-configured', enabled: false })
    const disable = await service.setConnectionEnabled({ connectionId: 'binance-primary', enabled: false })
    expect(disable.ok && disable.value.slots.find((slot) => slot.exchangeId === 'binance')?.status).toBe('disabled')
    expect(await service.setTradeSyncEnabled({ connectionId: 'binance-primary', enabled: true }))
      .toEqual({ ok: false, errorCode: 'not-enabled' })
  })

  it('getEgressIp：无参、并发去重、不落盘不写日志、不阻塞配置写命令，过时不缓存', async () => {
    const dir = tmpDir()
    const logs: string[] = []
    let probeCalls = 0
    let release: ((value: EgressIpResult) => void) | undefined
    const service = createRetrospectService({
      dataDir: dir,
      secretVault: createMemoryVault(),
      fetch: binanceFetch().fetchImpl,
      log: (_level, event) => { logs.push(event) },
      probeEgressIp: () => {
        probeCalls += 1
        return new Promise<EgressIpResult>((resolve) => { release = resolve })
      }
    })
    const first = service.getEgressIp()
    const second = service.getEgressIp()
    expect(probeCalls).toBe(1)
    // 不进入 serial 写队列：出口 IP 探测挂起时配置写命令照常完成。
    await expect(service.saveConnection({ exchangeId: 'binance' })).resolves.toMatchObject({ ok: true })
    const expected: EgressIpResult = {
      state: 'available', ip: '203.0.113.42', family: 'ipv4', checkedAt: '2026-12-22T12:00:00.000Z'
    }
    release!(expected)
    await expect(first).resolves.toEqual(expected)
    await expect(second).resolves.toEqual(expected)
    expect(readdirSync(dir).filter((name) => !name.startsWith('retrospect.sqlite'))).toEqual(['connections.json'])
    expect(logs).toEqual(['retrospect.connection.saved'])
    // 无跨请求缓存：同一时刻的并发去重结束后，再调一次重新探测。
    void service.getEgressIp()
    expect(probeCalls).toBe(2)
  })

  it('getEgressIp：探测失败返回 unavailable（带原因与时刻），不抛异常', async () => {
    const dir = tmpDir()
    const service = createRetrospectService({
      dataDir: dir,
      fetch: binanceFetch().fetchImpl,
      probeEgressIp: async () => {
        throw new Error('socket hang up')
      }
    })
    const result = await service.getEgressIp()
    expect(result.state).toBe('unavailable')
    if (result.state !== 'unavailable') throw new Error('expected unavailable')
    expect(['proxy-error', 'network-error', 'timeout', 'rate-limited', 'invalid-response']).toContain(result.reason)
    expect(Number.isNaN(Date.parse(result.checkedAt))).toBe(false)
    expect(readdirSync(dir).filter((name) => !name.startsWith('retrospect.sqlite'))).toEqual([])
  })

  it('开启交易同步触发首次窗口回补；resyncTrades 交给交易服务真实重建（不再只读触发）', async () => {
    const dir = tmpDir()
    const calls: Array<[string, string]> = []
    const service = createRetrospectService({
      dataDir: dir,
      secretVault: createMemoryVault(),
      fetch: okxFetch().fetchImpl,
      tradeServiceFactory: () => ({
        syncConnectionTrades: async (connectionId, mode) => {
          calls.push([connectionId, mode])
          return { ok: true as const }
        },
        listTrades: async () => ({ readAt: '', trades: [], unassignedIncome: [], historyCoverage: [], baseAssets: [] }),
        getTradeDetail: async () => ({
          readAt: '', trade: null, baseAsset: null, versions: [], executionLinks: [], incomeLinks: [],
          executions: [], unassignedIncome: [], historyCoverage: []
        }),
        pruneSyncRuns: async () => 0,
        reconcileStreams: async () => undefined,
        disposeStreams: () => undefined,
        close: () => undefined
      })
    })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    const toggled = await service.setTradeSyncEnabled({ connectionId: 'okx-primary', enabled: true })
    expect(toggled.ok).toBe(true)
    expect(calls).toContainEqual(['okx-primary', 'backfill'])
    const resynced = await service.resyncTrades({ connectionId: 'okx-primary' })
    expect(resynced.ok).toBe(true)
    expect(calls).toContainEqual(['okx-primary', 'resync'])
  })
})
