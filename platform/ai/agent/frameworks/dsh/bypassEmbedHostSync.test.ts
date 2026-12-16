import { beforeEach, describe, expect, it, vi } from 'vitest'

const resolveActiveProxyMock = vi.hoisted(() => vi.fn())
vi.mock('../../../../network/activeProxyState', () => ({ resolveActiveProxy: resolveActiveProxyMock }))

import { createHostSync, type HostCredentialResult } from './bypassEmbedHostSync'

function setup(options: {
  status?: string
  credential?: HostCredentialResult
} = {}) {
  const status = { current: options.status ?? 'ready' }
  const credential: { current: HostCredentialResult } = {
    current: options.credential ?? { ok: false, snapshot: { kind: 'no-provider' } }
  }
  const restartHost = vi.fn()
  const onRestart = vi.fn()
  const sync = createHostSync({
    getNetworkSettings: async () => ({ proxyBypassRules: 'localhost' }),
    resolveCredential: async () => credential.current,
    hostStatus: () => status.current,
    restartHost,
    onRestart
  })
  return { sync, status, credential, restartHost, onRestart }
}

describe('createHostSync', () => {
  beforeEach(() => {
    resolveActiveProxyMock.mockReset()
  })

  it('restarts a live host once when the effective proxy changes', async () => {
    const { sync, restartHost, onRestart } = setup()
    resolveActiveProxyMock.mockResolvedValue({ kind: 'direct' })
    await sync.proxyAtSpawn()

    resolveActiveProxyMock.mockResolvedValue({ kind: 'proxy', url: 'http://127.0.0.1:7888' })
    await sync.syncProxy()
    expect(restartHost).toHaveBeenCalledTimes(1)
    expect(onRestart).toHaveBeenCalledWith('proxy')

    await sync.syncProxy()
    expect(restartHost).toHaveBeenCalledTimes(1)
  })

  it('restarts once when the DeepSeek key appears after starting without it', async () => {
    const { sync, credential, restartHost, onRestart } = setup()
    await sync.credentialAtSpawn()

    credential.current = { ok: true, env: { DEEPSEEK_API_KEY: 'sk-test' } }
    await sync.syncCredential()
    expect(restartHost).toHaveBeenCalledTimes(1)
    expect(onRestart).toHaveBeenCalledWith('credential')

    await sync.syncCredential()
    expect(restartHost).toHaveBeenCalledTimes(1)
  })

  it('restarts when the key is removed or replaced', async () => {
    const credential: { current: HostCredentialResult } = {
      current: { ok: true, env: { DEEPSEEK_API_KEY: 'sk-one' } }
    }
    const status = { current: 'ready' }
    const restartHost = vi.fn()
    const sync = createHostSync({
      getNetworkSettings: async () => ({ proxyBypassRules: '' }),
      resolveCredential: async () => credential.current,
      hostStatus: () => status.current,
      restartHost,
      onRestart: vi.fn()
    })
    await sync.credentialAtSpawn()

    credential.current = { ok: true, env: { DEEPSEEK_API_KEY: 'sk-two' } }
    await sync.syncCredential()
    expect(restartHost).toHaveBeenCalledTimes(1)

    credential.current = { ok: false, snapshot: { kind: 'disabled' } }
    await sync.syncCredential()
    expect(restartHost).toHaveBeenCalledTimes(2)
  })

  it('leaves an idle host alone; its next spawn reads the current env', async () => {
    const { sync, status, credential, restartHost } = setup({ status: 'idle' })
    await sync.credentialAtSpawn()
    credential.current = { ok: true, env: { DEEPSEEK_API_KEY: 'sk-test' } }
    await sync.syncCredential()
    expect(restartHost).not.toHaveBeenCalled()
    status.current = 'ready'
    await sync.credentialAtSpawn()
    await sync.syncCredential()
    expect(restartHost).not.toHaveBeenCalled()
  })
})
