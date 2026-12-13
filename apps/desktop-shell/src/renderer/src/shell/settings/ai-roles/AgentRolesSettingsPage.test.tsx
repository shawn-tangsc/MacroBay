// @vitest-environment happy-dom
/**
 * 设置 › AI 角色（用户 2026-12-13：**重置整个删掉**，只允许启动换段）。
 *
 * 判据：
 *  a 清单条数与名字来自真实数据量（13 条，不是两三条夹具），且**每行没有动作按钮**
 *  b 有差异时出现「待应用 N 项」，点「应用」并确认后才调 apply
 *  c 明细要说清是谁、变了什么；不在下方列表的要标出来
 *  d 配置读不出来 / 还没建立 → 整屏一条状态，DOM 里零角色行
 *  e 坏配置下唯一的出路是「重建角色配置」，失败要给具名原因
 *  f 对账未完成时只说一句原因，不给任何可点动作
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfirmProvider } from '@platform/ui/components/confirm'

import { AgentRolesSettingsPage } from './AgentRolesSettingsPage'
import { agentRoleFailureText, agentRolesText } from './agentRolesText'
import type { AgentRolesBridge } from './agentRolesBridge'

let root: Root | undefined
let container: HTMLDivElement | undefined

const rows = Array.from({ length: 13 }, (_value, index) => ({
  roleId: `role-${index + 1}`,
  name: `角色 ${index + 1}`,
  sessionBytes: index === 0 ? undefined : 1024 * 1024 * (index + 1)
}))

function bridgeOf(overrides: Partial<AgentRolesBridge> = {}): AgentRolesBridge {
  return {
    list: vi.fn(async () => ({ rows, pending: 0 })),
    apply: vi.fn(async () => ({ retired: 0, created: 1 })),
    rebuildConfig: vi.fn(async () => ({ ok: true as const, roles: 14 })),
    ...overrides
  }
}

async function render(bridge: AgentRolesBridge): Promise<void> {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root!.render(
      <ConfirmProvider>
        <AgentRolesSettingsPage language="zh-CN" client={bridge} />
      </ConfirmProvider>
    )
  })
  await act(async () => { await Promise.resolve() })
  await act(async () => { await Promise.resolve() })
}

/** antd 会在两个汉字之间插一个空格（「应 用」），比较前统一去掉空白。 */
const normalize = (value: string | null | undefined): string => (value ?? '').replace(/\s+/gu, '')

const buttonByText = (text: string): HTMLButtonElement | undefined =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .find((button) => normalize(button.textContent) === normalize(text))

/** 确认框里的按钮：页面上也有「应用」，必须限定在弹窗里点。 */
const dialogButtonByText = (text: string): HTMLButtonElement | undefined => {
  const dialog = document.querySelector('[role="dialog"], .ant-modal')
  return Array.from(dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    .find((button) => normalize(button.textContent) === normalize(text))
}

beforeEach(() => { document.body.replaceChildren() })
afterEach(() => {
  act(() => { root?.unmount() })
  root = undefined
  container?.remove()
  container = undefined
  document.body.replaceChildren()
})

describe('AI 角色：只显示与「应用」，没有任何清会话的动作', () => {
  it('列出每一只角色、没拿到大小的写「未知」，且每行没有按钮', async () => {
    await render(bridgeOf())
    const items = document.querySelectorAll('[data-agent-role]')
    expect(items).toHaveLength(13)
    expect(items[0]?.textContent).toContain('角色 1')
    expect(items[0]?.textContent).toContain('会话大小未知')
    expect(items[12]?.textContent).toContain('角色 13')

    // 重置删掉了：13 行里一个按钮都不许有（连灰的也不许）。
    for (const item of Array.from(items)) {
      expect(item.querySelector('button')).toBeNull()
    }
  })

  it('简介不再承诺「重置」，并说明清上下文只在启动时发生', async () => {
    await render(bridgeOf())
    const intro = document.querySelector('.agent-roles-intro')?.textContent ?? ''
    expect(intro).toContain('清空对话不在这里')
    expect(intro).toContain('启动')
    expect(intro).not.toContain('重置会删除')
  })

  it('平台角色排在自己的组里，且在生肖那 13 行之后', async () => {
    const withPlatform = bridgeOf({
      list: vi.fn(async () => ({
        rows: [...rows, { roleId: 'chief', name: '小道童一卦', sessionBytes: 2048, group: 'platform' as const }],
        pending: 0
      }))
    })
    await render(withPlatform)
    const groups = Array.from(document.querySelectorAll('.agent-roles-group-title')).map((node) => node.textContent)
    expect(groups).toEqual(['平台角色'])
    const ids = Array.from(document.querySelectorAll('[data-agent-role]')).map((node) => node.getAttribute('data-agent-role'))
    expect(ids[ids.length - 1]).toBe('chief')
  })

  it('没有差异时页面顶部不出现「待应用」那一块', async () => {
    await render(bridgeOf())
    expect(document.querySelector('[data-agent-roles-pending]')).toBeNull()
  })

  it('有差异时出现待应用、说清是谁变了什么，确认后才调 apply', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({
        rows,
        pending: [
          { roleId: 'role-1', name: '角色 1', changes: ['instructions' as const] },
          { roleId: 'chief', name: '小道童一卦', changes: ['capabilities' as const] }
        ]
      }))
    })
    await render(bridge)
    const pending = document.querySelector('[data-agent-roles-pending]')
    expect(pending?.textContent).toContain('角色 1 · 人设有更新')
    expect(pending?.textContent).toContain('小道童一卦 · 能力有变化')
    expect(pending?.textContent).toContain('不在下方列表')

    const applyButton = buttonByText(agentRolesText['zh-CN'].apply)
    expect(applyButton).toBeDefined()
    await act(async () => { applyButton!.click() })
    expect(bridge.apply).not.toHaveBeenCalled()
    const confirm = dialogButtonByText(agentRolesText['zh-CN'].apply)
    await act(async () => { confirm!.click() })
    await act(async () => { await Promise.resolve() })
    expect(bridge.apply).toHaveBeenCalledTimes(1)
  })

  it('配置读不出来：整屏一条状态、DOM 里零角色行', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({ rows: [], pending: 0, failure: { kind: 'roster-unavailable', detail: 'bad', reason: 'unreadable' as const } }))
    })
    await render(bridge)
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(0)
    expect(document.body.textContent).toContain(agentRolesText['zh-CN'].unavailableUnreadable)
  })

  it('配置还没建立用的是另一句话（「缺少」不是「读不出来」）', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({ rows: [], pending: 0, failure: { kind: 'roster-unavailable', detail: 'missing', reason: 'missing' as const } }))
    })
    await render(bridge)
    expect(document.body.textContent).toContain(agentRolesText['zh-CN'].unavailableMissing)
    expect(document.body.textContent).not.toContain(agentRolesText['zh-CN'].unavailableUnreadable)
  })

  it('坏配置下唯一的出路是「重建角色配置」：重建成功回到列表', async () => {
    let broken = true
    const bridge = bridgeOf({
      list: vi.fn(async () => (broken
        ? { rows: [], pending: 0, failure: { kind: 'roster-unavailable', detail: 'bad', reason: 'unreadable' as const } }
        : { rows, pending: 0 })),
      rebuildConfig: vi.fn(async () => {
        broken = false
        return { ok: true as const, roles: 14 }
      })
    })
    await render(bridge)
    const rebuild = buttonByText(agentRolesText['zh-CN'].rebuildConfig)
    expect(rebuild).toBeDefined()
    await act(async () => { rebuild!.click() })
    await act(async () => { await Promise.resolve() })
    expect(bridge.rebuildConfig).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(13)
  })

  it('重建失败给具名原因，不把屏幕变成空白', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({ rows: [], pending: 0, failure: { kind: 'roster-unavailable', detail: 'bad', reason: 'unreadable' as const } })),
      rebuildConfig: vi.fn(async () => ({ ok: false as const, failure: { kind: 'write-failed', detail: 'readonly' } }))
    })
    await render(bridge)
    await act(async () => { buttonByText(agentRolesText['zh-CN'].rebuildConfig)!.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.body.textContent).toContain(agentRolesText['zh-CN'].rebuildFailed)
  })

  it('对账未完成：只说一句原因，不给任何可点动作', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({ rows, pending: 0, reconciling: true }))
    })
    await render(bridge)
    expect(document.body.textContent).toContain(agentRolesText['zh-CN'].reconcilingNote)
    expect(document.querySelectorAll('[data-agent-role] button')).toHaveLength(0)
  })
})

describe('失败码 → 读者那句话', () => {
  it('认得出的码给具体原因，认不出的一律回「这次没完成」', () => {
    const text = agentRolesText['zh-CN']
    expect(agentRoleFailureText(text, 'dsh-unavailable')).toBe(text.failures['dsh-unavailable'])
    expect(agentRoleFailureText(text, 'totally-new-kind')).toBe(text.failurePrefix)
    expect(agentRoleFailureText(text, undefined)).toBe(text.failurePrefix)
  })
})
