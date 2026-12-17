// @vitest-environment happy-dom
/**
 * 删掉 rendererBootModules 声明（或产品没声明）：首页不报错，14 座退化色环 + 首字占位，
 * 不是空舞台也不是错误态。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@products/generated/shellRegistry', () => ({
  productHomeContent: null,
  productRendererBootModules: [],
  productHomeHeaderActions: []
}))

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import { resetAgentAvatarUrlsForTests } from '@platform/agent-hall/desktop/avatarUrls'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { HomeContentMount } from './homeContentMount'

const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })
const projection: AgentHallProjection = {
  roster: [
    { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead' as const, title: title('甲', 'A'), order: 1 },
    { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead' as const, title: title('乙', 'B'), order: 2 }
  ],
  fixedRoles: [],
  declarations: [],
  duty: null
}
const ports: AgentHallLivePorts = {
  projection: async () => projection,
  statusSummary: async () => [],
  list: async () => ({
    items: [], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false
  }),
  detail: async (workKey) => ({ workKey, items: [], bodyState: 'ok' as const }),
  stream: async () => [],
  copy: async (input) => input.requests.map(() => null),
  subscribeAppended: () => () => undefined,
  subscribeStream: () => () => undefined
}

let container: HTMLDivElement | undefined
let root: Root | undefined

beforeEach(() => {
  resetAgentAvatarUrlsForTests()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => {
      current.unmount()
    })
  }
  container = undefined
  document.body.replaceChildren()
  resetAgentAvatarUrlsForTests()
})

describe('首页缺头像 URL', () => {
  it('没有启动模块声明：照常渲染，节点退化色环占位，不进入错误态', async () => {
    await act(async () => {
      root?.render(createElement(HomeContentMount, { language: 'zh-CN', timeZone: 'UTC', mode: 'live', ports }))
    })
    const deadline = Date.now() + 5000
    while (container?.querySelector('.mbh-root') === null && Date.now() < deadline) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
    }
    expect(container?.querySelector('.mbh-root')).not.toBeNull()
    expect(container?.querySelector('[data-state="error"]')).toBeNull()
    expect(container?.querySelectorAll('.mbh-node')).toHaveLength(2)
    expect(container?.querySelectorAll('.mbh-node img')).toHaveLength(0)
    expect(container?.querySelectorAll('.mbh-orb-fallback')).toHaveLength(2)
  })
})
