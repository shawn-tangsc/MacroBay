// @vitest-environment happy-dom
/**
 * §9.12 真实模式页头：壳的挂载点实际加载**生成注册表里的产品组件**（不是测试桩），
 * 两个动作按钮出现在首页页头，且「生成帖子」点下去走产品自己的桥。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { productHomeHeaderActions } from '@products/generated/shellRegistry'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { HomeLiveMount } from './HomeLiveMount'

// 产品渲染层启动模块（全量能力 UI）不属「页头动作真实加载」判据；不让它的模块求值耗时
// 拖爆首页首载的 3 秒 waitFor（同 HomeLiveMount / homeCapabilityEntry 等用例的写法）。
vi.mock('../bootModules', () => ({ loadRendererBootModules: async () => undefined }))

// 注册表的 `load()` 在用例中会动态 import 产品页头组件；单跑冷编译要十几秒，会把 3 秒的
// waitFor 拖爆。在用例收集期先经真实注册表预加载一遍，用例里仍断言真实加载与真实导出。
await Promise.all(productHomeHeaderActions.map((entry) => entry.load().catch(() => undefined)))

const ports: AgentHallLivePorts = {
  projection: async () => ({ roster: [], fixedRoles: [], declarations: [], duty: null }),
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
  subscribeStream: () => () => undefined,
  subscribeActivity: () => () => undefined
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
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function flush(turns = 8): Promise<void> {
  await act(async () => {
    for (let index = 0; index < turns; index += 1) await Promise.resolve()
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
  }
}

describe('首页真实模式页头加载产品组件', () => {
  it('从生成注册表实际加载 HomeHeaderActions：两颗按钮出现在页头，点「生成帖子」走 dsh 桥', async () => {
    expect(productHomeHeaderActions.length).toBeGreaterThan(0)
    const postGeneration = vi.fn(async () => ({ ok: true, detail: '', seconds: 0 }))
    const invoke = vi.fn(async (_product: string, method: string) => (
      method === 'marketAnalysis.getLatestAttempt' ? null : null
    ))
    vi.stubGlobal('platform', {
      products: { invoke },
      dsh: { postGeneration }
    })

    await act(async () => {
      root?.render(createElement(HomeLiveMount, { language: 'zh-CN', ports }))
    })
    await flush()
    await waitFor(() => container?.querySelector('.mbh-root') !== null)
    await waitFor(() => [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions button') ?? [])].length >= 2)

    const buttons = [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions button') ?? [])]
    expect(buttons.some((button) => (button.textContent ?? '').includes('立即分析'))).toBe(true)
    const postButton = buttons.find((button) => (button.textContent ?? '').includes('生成帖子'))
    expect(postButton).toBeDefined()
    expect(postButton!.disabled).toBe(false)

    await act(async () => {
      postButton!.click()
    })
    await flush()
    expect(postGeneration).toHaveBeenCalledTimes(1)
  })

  it('产品状态句由真实 HomeHeaderActions 渲染到页头下沿的状态行，不在 .mbh-actions 排里', async () => {
    const invoke = vi.fn(async (_product: string, method: string) => {
      if (method === 'marketAnalysis.requestInitialAnalysis') {
        throw new Error("Error invoking remote method 'platform:product-ipc-invoke': Error: analysis-already-available")
      }
      return null
    })
    vi.stubGlobal('platform', {
      products: { invoke },
      dsh: { postGeneration: vi.fn() }
    })

    await act(async () => {
      root?.render(createElement(HomeLiveMount, { language: 'zh-CN', ports }))
    })
    await flush()
    await waitFor(() => container?.querySelector('.mbh-root') !== null)
    await waitFor(() => [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions button') ?? [])].length >= 2)
    expect(container?.querySelector('.mbh-header-status p')).toBeNull()

    const analyze = [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions button') ?? [])]
      .find((button) => (button.textContent ?? '').includes('立即分析'))
    expect(analyze).toBeDefined()
    await act(async () => {
      analyze!.click()
    })
    await flush()
    await waitFor(() => (document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]').length > 0))
    const item = document.querySelector<HTMLElement>('[data-context-menu] [role="menuitem"]')
    await act(async () => {
      item!.click()
    })
    await flush()
    await waitFor(() => container?.querySelector('.mbh-header-status p[role="status"]') !== null)

    expect(container?.querySelector('.mbh-actions p')).toBeNull()
    expect((container?.querySelector('.mbh-header-status p')?.textContent ?? '').trim().length).toBeGreaterThan(0)
    expect(container?.querySelector('.mbh-header')?.nextElementSibling?.classList.contains('mbh-header-status')).toBe(true)
  })
})
