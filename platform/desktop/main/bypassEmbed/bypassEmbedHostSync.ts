/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 嵌入的 DSH 宿主在 spawn 时只继承一次环境（代理 + DEEPSEEK_API_KEY），运行中不会重新读取。
 * 设置提交、供应商保存后，如果有效出口或模型凭据变了，就重启宿主让新的环境生效。
 */

import { resolveActiveProxy } from '../../../network/activeProxyState'

import { proxyEnvironment, type BypassProxyDecision } from '../../../ai/agent/frameworks/dsh/bypassEmbedProxy'

export type HostProxyInput = { decision: BypassProxyDecision; bypassRules: string }
export type HostCredentialResult =
  | { ok: true; env: Readonly<Record<string, string>> }
  | { ok: false; snapshot: unknown }

const NO_CREDENTIAL_KEY = '"none"'

export function hostProxyEnvironmentKey(value: HostProxyInput): string {
  return JSON.stringify(proxyEnvironment(value))
}

export function hostCredentialEnvironmentKey(value: HostCredentialResult): string {
  return value.ok ? JSON.stringify(value.env) : NO_CREDENTIAL_KEY
}

export function createHostSync(input: {
  getNetworkSettings: () => Promise<{ proxyBypassRules: string }>
  resolveCredential: () => Promise<HostCredentialResult>
  hostStatus: () => string
  restartHost: () => void
  onRestart: (kind: 'proxy' | 'credential') => void
}): {
  proxyAtSpawn: () => Promise<HostProxyInput | null>
  credentialAtSpawn: () => Promise<HostCredentialResult>
  syncProxy: () => Promise<void>
  syncCredential: () => Promise<void>
} {
  let appliedProxyKey: string | null = null
  let appliedCredentialKey: string | null = null
  let inFlight = false

  function hostRunning(): boolean {
    const status = input.hostStatus()
    return status === 'ready' || status === 'starting'
  }

  async function readProxy(): Promise<HostProxyInput | null> {
    // 问 Chromium：`system` 跟随系统、`custom` 走用户填的那条、`none` 直连——三档同一答案来源。
    // 目标 URL 取一个「墙外且不在绕过清单里」的代表；绕过清单本身进 NO_PROXY。
    const decision = await resolveActiveProxy('https://www.deepseek.com')
    if (decision === null) return null
    const network = await input.getNetworkSettings()
    return { decision, bypassRules: network.proxyBypassRules }
  }

  async function sync<T>(
    read: () => Promise<T | null>,
    keyOf: (value: T) => string,
    applied: () => string | null,
    setApplied: (key: string) => void,
    kind: 'proxy' | 'credential'
  ): Promise<void> {
    if (inFlight || !hostRunning()) return
    inFlight = true
    try {
      const value = await read()
      if (value === null || applied() === null) return
      const nextKey = keyOf(value)
      if (nextKey === applied() || !hostRunning()) return
      setApplied(nextKey)
      input.onRestart(kind)
      input.restartHost()
    } finally {
      inFlight = false
    }
  }

  return {
    /** 子进程 spawn 前调用；记下这一份，后续 sync 才有比较基准。 */
    async proxyAtSpawn(): Promise<HostProxyInput | null> {
      const value = await readProxy()
      if (value !== null) appliedProxyKey = hostProxyEnvironmentKey(value)
      return value
    },
    async credentialAtSpawn(): Promise<HostCredentialResult> {
      const value = await input.resolveCredential()
      appliedCredentialKey = hostCredentialEnvironmentKey(value)
      return value
    },
    /** 代理设置提交后调用；宿主活着且出口变了就重启一次。 */
    async syncProxy(): Promise<void> {
      await sync(readProxy, hostProxyEnvironmentKey, () => appliedProxyKey, (key) => { appliedProxyKey = key }, 'proxy')
    },
    /** 模型凭据保存后调用；宿主活着且 Key 变了就重启一次。 */
    async syncCredential(): Promise<void> {
      await sync(
        () => input.resolveCredential(),
        hostCredentialEnvironmentKey,
        () => appliedCredentialKey,
        (key) => { appliedCredentialKey = key },
        'credential'
      )
    }
  }
}
