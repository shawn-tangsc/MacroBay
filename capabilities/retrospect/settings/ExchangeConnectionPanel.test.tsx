// @vitest-environment happy-dom
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { SecretMetadata, SecretOwnerScope, SecretRef, SecretVault } from '@platform/secrets/secretVaultTypes'
import { ConfirmProvider } from '@platform/ui/components/confirm'
import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { createRetrospectService, type RetrospectService } from '../application/connectionService'
import {
  RETROSPECT_CONFIG_METHODS,
  RETROSPECT_READ_METHODS
} from '../contracts/methods'
import { ExchangeConnectionPanel } from './ExchangeConnectionPanel'

const OKX_FIELDS = { apiKey: 'okx-key-secret', apiSecret: 'okx-secret-value', passphrase: 'okx-pass-value' }
const dirs: string[] = []
const roots: Root[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => root.unmount())
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Stored = { value: string; revision: number; createdAt: string; updatedAt: string; ref: string }

function memoryVault(): SecretVault {
  const entries = new Map<string, Stored>()
  const keyOf = (owner: SecretOwnerScope, ref: SecretRef): string => `${owner.ownerId}:${owner.namespace}:${ref}`
  const meta = (entry: Stored, ref: string): SecretMetadata => ({
    ref, owner: { ownerType: 'platform', ownerId: 'retrospect', namespace: 'exchange-credentials' },
    revision: entry.revision, hasSecret: true, preview: 'secret-set', createdAt: entry.createdAt, updatedAt: entry.updatedAt
  })
  return {
    async put({ owner, ref, value }) {
      const target = ref ?? 'auto'
      const now = new Date().toISOString()
      entries.set(keyOf(owner, target), { value, revision: 1, createdAt: now, updatedAt: now, ref: target })
      return meta(entries.get(keyOf(owner, target))!, target)
    },
    async get(ref, owner) { return entries.get(keyOf(owner, ref))?.value ?? null },
    async rotate(ref, owner, value) {
      const key = keyOf(owner, ref)
      const existing = entries.get(key)
      if (existing === undefined) throw new Error('missing')
      const updated = { ...existing, value, revision: existing.revision + 1, updatedAt: new Date().toISOString() }
      entries.set(key, updated)
      return meta(updated, ref)
    },
    async delete(ref, owner) { entries.delete(keyOf(owner, ref)) },
    async exists(ref, owner) { return entries.has(keyOf(owner, ref)) },
    async has(ref, owner) { return entries.has(keyOf(owner, ref)) },
    async inspect(ref, owner) {
      const entry = entries.get(keyOf(owner, ref))
      return entry === undefined ? null : meta(entry, ref)
    }
  }
}

function fakeResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  } as unknown as Response
}

function makeFetch(options: Readonly<{ writeKey?: boolean }> = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    if (url.includes('/api/v5/account/config')) {
      return fakeResponse({ code: '0', data: [{ perm: options.writeKey === true ? 'read_only,trade,withdraw' : 'read_only' }] })
    }
    return fakeResponse({ code: '0', data: [] })
  }) as typeof fetch
}

const FIXED_NOW = '2026-12-22T12:00:00.000Z'

function makeService(options: Readonly<{ fetch?: typeof fetch }> = {}): RetrospectService {
  const dir = mkdtempSync(join(tmpdir(), 'retrospect-ui-'))
  dirs.push(dir)
  return createRetrospectService({
    dataDir: dir,
    secretVault: memoryVault(),
    fetch: options.fetch ?? makeFetch(),
    now: () => FIXED_NOW
  })
}

type Call = Readonly<{ method: string; payload: unknown }>

function stubServiceBridge(service: RetrospectService): Call[] {
  const calls: Call[] = []
  const invoke = vi.fn(async (_productId: string, method: string, payload?: unknown) => {
    calls.push({ method, payload })
    switch (method) {
      case RETROSPECT_READ_METHODS.getState: return service.getState()
      case RETROSPECT_READ_METHODS.getExchangeCatalog: return service.getExchangeCatalog()
      case RETROSPECT_CONFIG_METHODS.saveConnection: return service.saveConnection(payload as never)
      case RETROSPECT_CONFIG_METHODS.setCredentials: return service.setCredentials(payload as never)
      case RETROSPECT_CONFIG_METHODS.revealCredential: return service.revealCredential(payload as never)
      case RETROSPECT_CONFIG_METHODS.testConnection: return service.testConnection(payload as never)
      case RETROSPECT_CONFIG_METHODS.setConnectionEnabled: return service.setConnectionEnabled(payload as never)
      case RETROSPECT_CONFIG_METHODS.setSyncPolicy: return service.setSyncPolicy(payload as never)
      case RETROSPECT_CONFIG_METHODS.setTradeSyncEnabled: return service.setTradeSyncEnabled(payload as never)
      case RETROSPECT_CONFIG_METHODS.refreshSnapshot: return service.refreshSnapshot(payload as never)
      case RETROSPECT_CONFIG_METHODS.resyncTrades: return service.resyncTrades(payload as never)
      case RETROSPECT_CONFIG_METHODS.clearCredentials: return service.clearCredentials(payload as never)
      default: throw new Error(`unexpected method ${method}`)
    }
  })
  vi.stubGlobal('platform', { products: { invoke } })
  return calls
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
  }
}

async function mountPanel(
  service: RetrospectService,
  options: Readonly<{ language?: 'zh-CN' | 'en-US'; timeZone?: string; focusTarget?: string }> = {}
): Promise<{ host: HTMLElement; calls: Call[] }> {
  const calls = stubServiceBridge(service)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <ShellLanguageProvider language={options.language ?? 'zh-CN'}>
        <ShellTimeZoneProvider timeZone={options.timeZone ?? 'UTC'}>
          <ConfirmProvider>
            <ExchangeConnectionPanel {...(options.focusTarget === undefined ? {} : { focusTarget: options.focusTarget })} />
          </ConfirmProvider>
        </ShellTimeZoneProvider>
      </ShellLanguageProvider>
    )
  })
  await waitFor(() => (host.querySelector('.retrospect-settings__title') !== null)
    || (host.textContent?.includes('正在读取连接配置…') === false && host.textContent?.includes('Loading connection settings…') === false && host.textContent.trim() !== ''))
  return { host, calls }
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function buttonByText(host: ParentNode, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((candidate) => candidate.textContent?.trim() === text)
  if (button === undefined) throw new Error(`button not found: ${text}`)
  return button
}

describe('ExchangeConnectionPanel（B1 配置面）', () => {
  it('初始态：两卡可切换、待接入 6 行只读、全局默认均衡；无顶部触发按钮；切换后焦点回选中卡', async () => {
    const service = makeService()
    const { host } = await mountPanel(service)
    expect(host.textContent).toContain('交易所账户与同步')
    expect(host.textContent).toContain('币安')
    expect(host.textContent).toContain('OKX（欧易）')
    expect(host.textContent).toContain('待接入清单 6')
    expect(host.textContent).toContain('全局默认同步策略')
    expect(host.textContent).toContain('当前默认：均衡')
    expect(host.textContent).not.toContain('持仓复盘')
    expect(host.textContent).not.toContain('Position review')
    expect(host.querySelector('.retrospect-settings > .retrospect-settings__disclosure')).toBeNull()
    const credsSection = host.querySelector('section[aria-label="连接交易所账户"]')
    expect(credsSection?.textContent).toContain('午马只读你的账户，不会下单、撤单或转账。')
    expect(credsSection?.querySelector('h3')?.textContent).toBe('连接交易所账户')
    const cards = [...host.querySelectorAll<HTMLButtonElement>('[data-connection-card]')]
    expect(cards.map((card) => card.getAttribute('data-connection-card'))).toEqual(['binance', 'okx'])
    expect(cards[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(cards[1]?.getAttribute('aria-pressed')).toBe('false')
    const cardTop = cards[0]?.querySelector('.retrospect-settings__card-top')
    expect(cardTop?.firstElementChild?.classList.contains('retrospect-settings__card-check')).toBe(true)
    const waitlist = [...host.querySelectorAll<HTMLElement>('.retrospect-settings__waitlist-row')]
    expect(waitlist).toHaveLength(6)
    expect(waitlist.map((row) => row.firstElementChild?.textContent)).toEqual(['Bybit', 'Bitget', 'Gate', 'HTX', 'Coinbase', 'Kraken'])
    for (const row of waitlist) {
      expect(row.querySelector('button, input, [role="switch"], [tabindex]')).toBeNull()
      expect(row.textContent).toContain('待接入')
      expect(row.tagName).toBe('LI')
    }
    await act(async () => { cards[1]!.click() })
    await flush()
    expect(cards[1]?.getAttribute('aria-pressed')).toBe('true')
    expect(cards[0]?.getAttribute('aria-pressed')).toBe('false')
    expect(document.activeElement).toBe(cards[1])
    expect(host.textContent).toContain('Passphrase')
  })

  it('focusTarget：未配置 exchangeId 选中表单并聚焦首个必填输入；connectionId 聚焦标题；:trade-sync 聚焦交易同步开关', async () => {
    const service = makeService()
    const first = await mountPanel(service, { focusTarget: 'okx' })
    await waitFor(() => first.host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')?.getAttribute('aria-pressed') === 'true')
    const okxCard = first.host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')
    expect(okxCard?.getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => document.activeElement === first.host.querySelectorAll<HTMLInputElement>('input')[0])
    const inputs = [...first.host.querySelectorAll<HTMLInputElement>('input')]
    expect(inputs.length).toBe(3)
    expect(document.activeElement).toBe(inputs[0])
    expect(document.activeElement?.getAttribute('type')).toBe('password')
    await act(async () => roots.pop()!.unmount())
    first.host.remove()

    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })

    const second = await mountPanel(service, { focusTarget: 'okx-primary:trade-sync' })
    await waitFor(() => second.host.querySelector('[data-retrospect-trade-sync] [role=switch]') !== null)
    await waitFor(() => document.activeElement === second.host.querySelector('[data-retrospect-trade-sync] [role=switch]'))
    const tradeSwitch = second.host.querySelector<HTMLElement>('[data-retrospect-trade-sync] [role=switch]')
    expect(tradeSwitch).not.toBeNull()
    expect(document.activeElement).toBe(tradeSwitch)
    await act(async () => roots.pop()!.unmount())
    second.host.remove()

    const third = await mountPanel(service, { focusTarget: 'okx-primary' })
    await waitFor(() => third.host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')?.getAttribute('aria-pressed') === 'true')
    await waitFor(() => document.activeElement === third.host.querySelector('.retrospect-settings__title'))
    expect(third.host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(third.host.querySelector('.retrospect-settings__title'))

    await act(async () => { await service.clearCredentials({ connectionId: 'okx-primary' }) })
    await act(async () => roots.pop()!.unmount())
    third.host.remove()
    const fourth = await mountPanel(service, { focusTarget: 'okx-primary' })
    await waitFor(() => fourth.host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')?.getAttribute('aria-pressed') === 'true')
    await waitFor(() => document.activeElement === fourth.host.querySelectorAll<HTMLInputElement>('input')[0])
    expect(fourth.host.querySelectorAll<HTMLInputElement>('input')).toHaveLength(3)
  })

  it('表单：缺必填不能测试并指出字段；测试过可保存、改字段作废测试；保存后掩码、启用后可开启交易同步', async () => {
    const service = makeService()
    const { host, calls } = await mountPanel(service)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')!.click())
    await flush()
    const inputs = [...host.querySelectorAll<HTMLInputElement>('input')]
    expect(inputs).toHaveLength(3)
    expect(inputs.every((input) => input.getAttribute('type') === 'password')).toBe(true)
    await typeInto(inputs[0]!, OKX_FIELDS.apiKey)
    await typeInto(inputs[1]!, OKX_FIELDS.apiSecret)
    await act(async () => buttonByText(host, '测试连接').click())
    await flush()
    const formSection = host.querySelector('section[aria-label="连接交易所账户"]')
    expect(formSection?.textContent).toContain('必填字段未填：Passphrase。')
    const formText = formSection?.textContent ?? ''
    expect(formText.indexOf('午马只读你的账户，不会下单、撤单或转账。'))
      .toBeLessThan(formText.indexOf('必填字段未填：Passphrase。'))
    expect(calls.filter((call) => call.method === 'retrospect.testConnection')).toHaveLength(0)
    expect(buttonByText(host, '保存凭证').disabled).toBe(true)

    await typeInto(inputs[2]!, OKX_FIELDS.passphrase)
    await act(async () => buttonByText(host, '测试连接').click())
    await flush()
    expect(host.textContent).toContain('凭证校验通过，可以保存并启用。')
    const testedForm = host.querySelector('section[aria-label="连接交易所账户"]')
    expect(testedForm?.querySelectorAll('.retrospect-settings__check-row')).toHaveLength(5)
    expect(testedForm?.textContent).toContain('只读权限检查')
    expect(buttonByText(host, '保存凭证').disabled).toBe(false)

    // 测试后改任一字段：作废测试，保存再次禁用
    await typeInto(inputs[2]!, 'changed-pass')
    expect(host.textContent).not.toContain('凭证校验通过，可以保存并启用。')
    expect(buttonByText(host, '保存凭证').disabled).toBe(true)
    await typeInto(inputs[2]!, OKX_FIELDS.passphrase)
    await act(async () => buttonByText(host, '测试连接').click())
    await flush()
    await act(async () => buttonByText(host, '保存凭证').click())
    await waitFor(() => host.textContent?.includes('已停用') ?? false)
    expect(host.textContent).toContain('已停用')
    expect(host.querySelectorAll('.retrospect-settings__check-row')).toHaveLength(5)
    expect(host.textContent).toContain('可用')
    // 已保存字段掩码；明文不进 DOM
    for (const field of ['apiKey', 'apiSecret', 'passphrase']) {
      expect(host.querySelector(`[data-credential-value="${field}"]`)?.textContent).toBe('••••••••')
    }
    for (const secret of Object.values(OKX_FIELDS)) expect(host.textContent).not.toContain(secret)
    // 连接未启用：刷新与重同步各自给出对应禁用原因；不声称已同步数据
    expect(host.textContent).toContain('连接未启用，无法刷新快照。')
    expect(host.textContent).toContain('连接未启用，无法重同步交易。')
    expect(host.textContent).toContain('先启用连接')
    expect(host.textContent).not.toContain('已同步最近 30 天')
    const ops = host.querySelector('section[aria-label="凭证操作"]')!
    const replaceButton = [...ops.querySelectorAll<HTMLButtonElement>('button')]
      .find((candidate) => candidate.textContent?.replace(/\s+/gu, '') === '更换凭证')
    expect(replaceButton).toBeDefined()
    await act(async () => replaceButton!.click())
    await flush()
    expect(host.querySelector('section[aria-label="更换凭证"] h3')?.textContent).toBe('更换凭证')
    const cancelButton = [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((candidate) => candidate.textContent?.replace(/\s+/gu, '') === '取消')
    expect(cancelButton).toBeDefined()
    await act(async () => cancelButton!.click())
    await flush()
    // 启用开关：保存后可启用
    const enableSwitch = host.querySelector<HTMLElement>('.retrospect-settings__switch-row [role=switch]')!
    expect(enableSwitch.getAttribute('aria-disabled')).not.toBe('true')
    await act(async () => enableSwitch.click())
    await waitFor(() => host.textContent?.includes('正常') ?? false)
    expect(host.textContent).toContain('正常')
    const tradeSwitch = host.querySelector<HTMLElement>('[data-retrospect-trade-sync] [role=switch]')!
    expect(tradeSwitch.getAttribute('aria-disabled')).not.toBe('true')
    await act(async () => tradeSwitch.click())
    await waitFor(() => tradeSwitch.getAttribute('aria-checked') === 'true')
    expect(host.textContent).toContain('交易同步')
    expect(tradeSwitch.getAttribute('aria-checked')).toBe('true')
    // B1 只存开关、没有同步过：如实显示还没有同步
    expect(host.textContent).toContain('还没有同步')
    expect(host.textContent).not.toContain('已同步最近 30 天')
  })

  it('同步段：未启用时不给实时档行、交易同步禁用给先启用连接；启用后 OKX 只显示轮询', async () => {
    const service = makeService()
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setSyncPolicy({ connectionId: 'okx-primary', policy: 'realtime' })
    const { host } = await mountPanel(service, { focusTarget: 'okx-primary' })
    await waitFor(() => host.querySelector('[data-connection-card="okx"]')?.getAttribute('aria-pressed') === 'true')
    expect(host.textContent).toContain('连接未启用，无法刷新快照。')
    expect(host.textContent).toContain('连接未启用，无法重同步交易。')
    expect(host.textContent).toContain('先启用连接')
    expect(host.textContent).not.toContain('成交更新')
    expect(host.textContent).not.toContain('实时成交流')
    const tradeSwitch = host.querySelector<HTMLElement>('[data-retrospect-trade-sync] [role=switch]')!
    expect((tradeSwitch as HTMLButtonElement).disabled).toBe(true)
    const enableSwitch = host.querySelector<HTMLElement>('.retrospect-settings__switch-row [role=switch]')!
    await act(async () => enableSwitch.click())
    await waitFor(() => host.textContent?.includes('正常') ?? false)
    await waitFor(() => host.textContent?.includes('成交更新') ?? false)
    expect(host.textContent).toContain('轮询')
    expect(host.textContent).not.toContain('实时成交流')
  })

  it('更换凭证态只显示凭据表单：旧状态/同步/凭证操作隐藏，测试后只有一份 5 项检查且带小节标题', async () => {
    const service = makeService()
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    const { host } = await mountPanel(service, { focusTarget: 'okx-primary' })
    await waitFor(() => host.querySelector('[data-connection-card="okx"]')?.getAttribute('aria-pressed') === 'true')
    expect(host.textContent).toContain('连接状态')
    expect(host.textContent).toContain('同步')
    expect(host.textContent).toContain('凭证操作')
    expect(host.querySelectorAll('.retrospect-settings__check-rows')).toHaveLength(1)
    expect(host.querySelectorAll('.retrospect-settings__check-row')).toHaveLength(5)

    await act(async () => buttonByText(host, '更换凭证').click())
    await flush()
    const replaceSection = host.querySelector('section[aria-label="更换凭证"]')
    expect(replaceSection?.querySelector('h3')?.textContent).toBe('更换凭证')
    expect(host.textContent).not.toContain('连接状态')
    expect(host.textContent).not.toContain('凭证操作')
    expect(host.querySelectorAll('.retrospect-settings__check-row')).toHaveLength(0)
    const inputs = [...host.querySelectorAll<HTMLInputElement>('input')]
    expect(inputs).toHaveLength(3)
    await typeInto(inputs[0]!, OKX_FIELDS.apiKey)
    await typeInto(inputs[1]!, OKX_FIELDS.apiSecret)
    await typeInto(inputs[2]!, OKX_FIELDS.passphrase)
    await act(async () => buttonByText(host, '测试连接').click())
    await waitFor(() => host.textContent?.includes('凭证校验通过，可以保存并启用。') ?? false)
    expect(host.querySelectorAll('.retrospect-settings__check-rows')).toHaveLength(1)
    expect(host.querySelectorAll('.retrospect-settings__check-row')).toHaveLength(5)
    expect(replaceSection?.textContent).toContain('只读权限检查')

    await act(async () => buttonByText(host, '取消').click())
    await flush()
    expect(host.querySelector('section[aria-label="只读凭据"]')).not.toBeNull()
    expect(host.textContent).toContain('连接状态')
    expect(host.textContent).toContain('凭证操作')
  })

  it('刷新遇到权限不足：页面不露 {missing} 占位符，最近错误用短因', async () => {
    let fail = false
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/api/v5/account/config')) return fakeResponse({ code: '0', data: [{ perm: 'read_only' }] })
      if (fail && (url.includes('/account/balance') || url.includes('/account/positions'))) {
        return fakeResponse({ code: '50109', msg: 'permission denied' }, 200)
      }
      return fakeResponse({ code: '0', data: [] })
    }) as typeof fetch
    const service = makeService({ fetch: fetchImpl })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    fail = true
    const { host } = await mountPanel(service, { focusTarget: 'okx-primary' })
    await act(async () => buttonByText(host, '刷新快照').click())
    await waitFor(() => host.textContent?.includes('最近错误：') ?? false)
    expect(host.textContent).not.toContain('{missing}')
    expect(host.textContent).toContain('最近错误：只读权限不足')
  })

  it('失败连接卡摘要给短因；已清凭证的 connectionId focusTarget 落表单首个必填凭据', async () => {
    const badFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url.includes('/api/v5/account/config')) return fakeResponse({ code: '50111', msg: 'Invalid OK-ACCESS-KEY' }, 401)
      return fakeResponse({ code: '0', data: [] })
    }) as typeof fetch
    const service = makeService({ fetch: badFetch })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    const { host } = await mountPanel(service)
    await waitFor(() => host.querySelector('[data-connection-card="okx"]')?.textContent?.includes('凭证无效') ?? false)
    const card = host.querySelector('[data-connection-card="okx"]')
    expect(card?.textContent).toContain('失败')
    expect(card?.textContent).toContain('凭证无效')
    expect(card?.textContent).not.toContain('还没有同步')
  })

  it('带写权限 Key 持续警示但不拦；显隐一次一个字段、复制走单字段；清除凭证弹确认框并显示清除后提示', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const service = makeService({ fetch: makeFetch({ writeKey: true }) })
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    await service.setConnectionEnabled({ connectionId: 'okx-primary', enabled: true })
    const { host } = await mountPanel(service)
    await act(async () => host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')!.click())
    await flush()
    expect(host.textContent).toContain('这个 Key 带有交易或提现权限。本应用只读取数据，仍建议换成只读 Key。')

    const showKey = host.querySelector<HTMLButtonElement>('button[aria-label="显示 API Key"]')!
    await act(async () => showKey.click())
    await waitFor(() => host.querySelector('[data-credential-value="apiKey"]')?.textContent === OKX_FIELDS.apiKey)
    expect(host.querySelector('[data-credential-value="apiKey"]')?.textContent).toBe(OKX_FIELDS.apiKey)
    const showSecret = host.querySelector<HTMLButtonElement>('button[aria-label="显示 Secret"]')!
    await act(async () => showSecret.click())
    await waitFor(() => host.querySelector('[data-credential-value="apiSecret"]')?.textContent === OKX_FIELDS.apiSecret)
    expect(host.querySelector('[data-credential-value="apiKey"]')?.textContent).toBe('••••••••')
    expect(host.querySelector('[data-credential-value="apiSecret"]')?.textContent).toBe(OKX_FIELDS.apiSecret)

    const copyPass = host.querySelector<HTMLButtonElement>('button[aria-label="复制 Passphrase"]')!
    await act(async () => copyPass.click())
    await waitFor(() => writeText.mock.calls.length > 0)
    expect(writeText).toHaveBeenCalledWith(OKX_FIELDS.passphrase)
    expect(host.textContent).toContain('已复制')

    await act(async () => buttonByText(host, '清除凭证').click())
    await waitFor(() => document.body.textContent?.includes('清除 OKX（欧易）') ?? false)
    expect(document.body.textContent).toContain('清除 OKX（欧易）')
    expect(document.body.textContent).toContain('清除这条连接的凭证会停用它，并删除已保存的凭据（OKX 还包括 Passphrase）。')
    const confirmButton = [...document.body.querySelectorAll<HTMLButtonElement>('.ant-modal button')]
      .find((candidate) => candidate.textContent?.replace(/\s+/gu, '') === '清除')
    expect(confirmButton).toBeDefined()
    await act(async () => confirmButton!.click())
    await waitFor(() => host.textContent?.includes('凭证已清除。这条连接已同步的数据仍保留，但不再更新。') ?? false)
    expect(host.textContent).toContain('凭证已清除。这条连接已同步的数据仍保留，但不再更新。')
    expect(host.querySelector<HTMLButtonElement>('[data-connection-card="okx"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelectorAll<HTMLInputElement>('input')).toHaveLength(3)
  })

  it('英文与设置时区：时刻按读者时区格式化，不写死 UTC+8', async () => {
    const service = makeService()
    await service.saveConnection({ exchangeId: 'okx' })
    await service.testConnection({ exchangeId: 'okx', fields: OKX_FIELDS })
    await service.setCredentials({ connectionId: 'okx-primary', fields: OKX_FIELDS })
    const { host } = await mountPanel(service, { language: 'en-US', timeZone: 'Asia/Shanghai', focusTarget: 'okx-primary' })
    expect(host.textContent).toContain('Exchange accounts and sync')
    expect(host.textContent).toContain('Last checked 2026-12-22 20:00 GMT+8')
    expect(host.textContent).not.toContain('UTC+8')
  })
})
