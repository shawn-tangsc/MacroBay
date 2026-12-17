// @vitest-environment happy-dom
/**
 * 首页冷启动头像（§11.1.2 ⑧）：不 import 任何产品页面模块，直接渲染首页真实模式，
 * 壳启动模块先求值 → 14 座都出 <img src>。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import { agentAvatarUrlOf, resetAgentAvatarUrlsForTests } from '@platform/agent-hall/desktop/avatarUrls'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { HomeContentMount } from './homeContentMount'

const title = (zh: string, en: string) => ({ 'zh-CN': zh, 'en-US': en })
const ZODIAC = [
  'rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat', 'monkey', 'rooster', 'dog', 'pig'
] as const

const projection: AgentHallProjection = {
  roster: ZODIAC.map((name, index) => ({
    agentId: `zodiac-${name}`,
    capabilityId: `cap-${name}`,
    role: 'lead' as const,
    title: title(`生肖-${name}`, `Zodiac ${name}`),
    order: index + 1
  })),
  fixedRoles: [
    { agentId: 'chief', seat: 'coordinator', title: title('小道童', 'Chief') },
    { agentId: 'channel-bot', seat: 'external', title: title('祖师爷', 'Founder') }
  ],
  declarations: [],
  duty: null
}

const ports: AgentHallLivePorts = {
  projection: async () => projection,
  statusSummary: async () => [],
  list: async () => ({
    items: [],
    nextAfterSeq: null,
    nextBeforeSeq: null,
    oldestSeq: null,
    hasMore: false,
    cursorExpired: false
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

describe('首页冷启动头像', () => {
  it('未打开过产品页：首页真实模式等启动模块求值后 14 座都出 <img src>', async () => {
    resetAgentAvatarUrlsForTests()
    expect(agentAvatarUrlOf('zodiac-rat')).toBeUndefined()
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
    expect(agentAvatarUrlOf('zodiac-rat')).toBeTruthy()
    expect(agentAvatarUrlOf('channel-bot')).toBeTruthy()
    const images = [...(container?.querySelectorAll<HTMLImageElement>('.mbh-node img') ?? [])]
    expect(images).toHaveLength(14)
    expect(images.every((image) => (image.getAttribute('src') ?? '') !== '')).toBe(true)
  })
})
