import { afterEach, describe, expect, it } from 'vitest'

import { AGENT_FRAMEWORK_PROVIDERS } from '../frameworks'
import { STUB_CAPABILITIES, STUB_PROVIDER } from '../frameworks/stub/stubProvider'
import { AGENT_CAPABILITY_IDS, type FrameworkCapabilities } from './capabilities'
import { AgentCapabilityUnsupportedError } from './capabilityErrors'
import { groupTaskRooms, runGroupTask } from './groupTask'
import { configureAgentFrameworkProvider, currentAgentFrameworkProvider, resetAgentFrameworkProviderSelection } from './providerSelection'
import { resolveHostRoomIdByName } from './rooms'

afterEach(() => {
  resetAgentFrameworkProviderSelection()
})

function stubProviders() {
  return [...AGENT_FRAMEWORK_PROVIDERS, STUB_PROVIDER]
}

describe('S4 可切换性验证：假提供方 stub', () => {
  it('编译级：stub 实现 FrameworkCapabilities，能力声明覆盖全部能力 id', () => {
    const capabilities: FrameworkCapabilities = STUB_CAPABILITIES
    expect(capabilities.uiHost).toBe('none')
    for (const capability of AGENT_CAPABILITY_IDS) {
      const support = capabilities[capability]
      expect(support.state === 'supported' || support.state === 'unsupported' || support.state === 'partial').toBe(true)
    }
    expect(STUB_PROVIDER.id).toBe('stub')
    expect(STUB_PROVIDER.capabilities).toBe(capabilities)
  })

  it('运行级：provider 设为 stub 后跑一次群任务入口 → 具名 unsupported，不是空结果/超时/回落 dsh', async () => {
    configureAgentFrameworkProvider({ id: 'stub', providers: stubProviders() })
    expect(currentAgentFrameworkProvider().id).toBe('stub')
    await expect(runGroupTask({} as never)).rejects.toMatchObject({
      name: 'AgentCapabilityUnsupportedError',
      code: 'agent-capability-unsupported',
      capability: 'groupTask',
      providerId: 'stub',
      reason: 'not-implemented'
    })
  })

  it('缺口可见级：stub 声明 rooms unsupported + uiHost none，房间入口与群任务房间入口都抛具名 unsupported', async () => {
    configureAgentFrameworkProvider({ id: 'stub', providers: stubProviders() })
    const provider = currentAgentFrameworkProvider()
    expect(provider.capabilities.uiHost).toBe('none')
    expect(provider.capabilities.rooms).toEqual({ state: 'unsupported', reason: 'not-in-framework' })

    let roomsError: unknown
    try {
      await resolveHostRoomIdByName('值班房间')
    } catch (error) {
      roomsError = error
    }
    expect(roomsError).toBeInstanceOf(AgentCapabilityUnsupportedError)
    expect(roomsError).toMatchObject({
      code: 'agent-capability-unsupported',
      capability: 'rooms',
      providerId: 'stub',
      reason: 'not-in-framework'
    })

    expect(() => groupTaskRooms()).toThrow(AgentCapabilityUnsupportedError)
  })
})
