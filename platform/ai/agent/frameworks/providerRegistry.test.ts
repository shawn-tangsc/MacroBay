import { describe, expect, it } from 'vitest'

import { AGENT_CAPABILITY_IDS, type CapabilitySupport } from '../capabilities/capabilities'
import {
  AGENT_FRAMEWORK_PROVIDERS,
  AgentFrameworkProviderNotFoundError,
  DEFAULT_AGENT_FRAMEWORK_PROVIDER_ID,
  capabilitySupportOf,
  resolveAgentFrameworkProvider
} from './index'

function isValidSupport(support: CapabilitySupport): boolean {
  if (support.state === 'supported') return true
  if (support.state === 'unsupported') {
    return support.reason === 'not-in-framework' || support.reason === 'not-implemented'
  }
  return support.state === 'partial' && support.missing.length > 0
}

describe('agent 框架提供方注册表', () => {
  it('每个提供方都为全部能力声明了 supported 或具名 unsupported', () => {
    for (const provider of AGENT_FRAMEWORK_PROVIDERS) {
      expect(provider.capabilities.uiHost === 'standalone-window' || provider.capabilities.uiHost === 'none').toBe(true)
      for (const capability of AGENT_CAPABILITY_IDS) {
        const support = capabilitySupportOf(provider, capability)
        expect(isValidSupport(support), `${provider.id}.${capability} 声明不合法：${JSON.stringify(support)}`).toBe(true)
      }
    }
  })

  it('提供方 id 唯一，默认提供方在注册表里', () => {
    const ids = AGENT_FRAMEWORK_PROVIDERS.map((provider) => provider.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain(DEFAULT_AGENT_FRAMEWORK_PROVIDER_ID)
  })

  it('没选过或空白 → 默认 dsh；显式选了不存在的 id → 具名错误并列出可用项，不回落', () => {
    expect(resolveAgentFrameworkProvider().id).toBe('dsh')
    expect(resolveAgentFrameworkProvider('   ').id).toBe('dsh')

    let caught: unknown
    try {
      resolveAgentFrameworkProvider('not-a-framework')
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(AgentFrameworkProviderNotFoundError)
    const named = caught as AgentFrameworkProviderNotFoundError
    expect(named.code).toBe('agent-framework-provider-not-found')
    expect(named.requestedId).toBe('not-a-framework')
    expect(named.availableIds).toEqual(['dsh'])
    expect(named.message).toContain('not-a-framework')
    expect(named.message).toContain('available: dsh')
  })

  it('dsh 声明的当前能力：独立窗口 + 七项均 supported', () => {
    const dsh = resolveAgentFrameworkProvider('dsh')
    expect(dsh.capabilities.uiHost).toBe('standalone-window')
    for (const capability of AGENT_CAPABILITY_IDS) {
      expect(capabilitySupportOf(dsh, capability), capability).toEqual({ state: 'supported' })
    }
  })
})
