// @vitest-environment happy-dom
/**
 * 设置 › AI 角色（用户 2026-12-10：重置 = 改名带走历史 + 原名新建，不删）。
 *
 * 判据（Chief 12-10）：
 *  a 清单条数与名字来自真实数据量（这里用 13 条，不是两三条夹具）
 *  b 点「重置」先出确认框；取消 → 一条 IPC 都不发
 *  c 确认 → 只有该 roleId 走 reset，其余行一次都不发
 *  d 有差异时出现「待应用 N 项」，点「应用」并确认后才调 apply
 *  e 某一行失败 → 只在那行显示具名原因，其余行不受影响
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
    previewReset: vi.fn(async (roleId: string) => {
      const row = rows.find((candidate) => candidate.roleId === roleId)!
      return { name: row.name, sessionBytes: row.sessionBytes }
    }),
    reset: vi.fn(async (roleId: string) => ({ roleId, renamedTo: `${roleId} · 2026-12-10 05:45 GMT+8`, createdBotId: 'new-bot' })),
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

/** antd 会在两个汉字之间插一个空格（「重 置」），比较前统一去掉空白。 */
const normalize = (value: string | null | undefined): string => (value ?? '').replace(/\s+/gu, '')

const buttonByText = (text: string): HTMLButtonElement | undefined =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
    .find((button) => normalize(button.textContent) === normalize(text))

/** 确认框里的按钮：行内也有「重置」「应用」，必须限定在弹窗里点。 */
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

describe('AI 角色：逐角色重置（改名 + 新建，不删）', () => {
  it('lists every role from the real payload, with an unknown session size shown as unknown', async () => {
    await render(bridgeOf())
    const items = document.querySelectorAll('[data-agent-role]')
    expect(items).toHaveLength(13)
    expect(items[0]?.textContent).toContain('角色 1')
    expect(items[0]?.textContent).toContain('会话大小未知')
    expect(items[12]?.textContent).toContain('角色 13')
    // 顶部那句必须讲删除（2026-12-10 重置改成删旧建新，不可恢复）
    expect(document.querySelector('.agent-roles-intro')?.textContent).toContain('删除')
    expect(document.querySelector('.agent-roles-intro')?.textContent).not.toContain('不删除任何东西')
  })

  it('asks before resetting and sends nothing when cancelled', async () => {
    const bridge = bridgeOf()
    await render(bridge)
    await act(async () => { buttonByText('重置')?.click() })
    await act(async () => { await Promise.resolve() })
    // 确认框讲的是删除、不可恢复；条数拿不到就写「条数未知」，不许写 0。
    expect(document.body.textContent).toContain('将删除「角色 1」的会话（条数未知）')
    expect(document.body.textContent).toContain('这一步不可恢复')

    await act(async () => { dialogButtonByText('取消')?.click() })
    expect(bridge.reset).not.toHaveBeenCalled()
  })

  it('shows the message count from the kernel when it is available', async () => {
    const bridge = bridgeOf({
      previewReset: vi.fn(async (roleId: string) => ({
        name: '巳蛇 · 审稿发帖',
        sessionBytes: 1024,
        messageCount: 412
      }))
    })
    await render(bridge)
    await act(async () => { buttonByText('重置')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.body.textContent).toContain('将删除「巳蛇 · 审稿发帖」的会话（共 412 条消息）')
  })

  it('lists platform roles (祖师爷 / 小道童) in their own group after the roster', async () => {
    const withPlatform = [
      ...rows,
      { roleId: 'channel-bot', name: '祖师爷', sessionBytes: 2048, group: 'platform' as const },
      { roleId: 'chief', name: '小道童一卦', sessionBytes: undefined, group: 'platform' as const }
    ]
    await render(bridgeOf({ list: vi.fn(async () => ({ rows: withPlatform, pending: 0 })) }))

    expect(document.querySelector('.agent-roles-group-title')?.textContent).toBe('平台角色')
    expect(document.querySelector('[data-agent-role="channel-bot"]')?.textContent).toContain('祖师爷')
    expect(document.querySelector('[data-agent-role="chief"]')?.textContent).toContain('小道童一卦')
    // 12 生肖那组仍然只有 13 条里的前 13 条；平台两只不混进去
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(15)
  })

  it('warns about rebuilds in the batch confirm, and does not warn when only instructions change', async () => {
    const rebuilding = bridgeOf({
      list: vi.fn(async () => ({
        rows,
        pending: [
          { roleId: 'role-1', name: '角色 1', changes: ['capabilities' as const] },
          { roleId: 'role-2', name: '角色 2', changes: ['instructions' as const] }
        ]
      }))
    })
    await render(rebuilding)
    await act(async () => { buttonByText('应用')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.body.textContent).toContain('将更新 2 只角色，其中 1 只会重建会话（不可恢复）')
    await act(async () => { dialogButtonByText('取消')?.click() })
  })

  it('does not warn about rebuilds when the batch only changes instructions', async () => {
    await render(bridgeOf({
      list: vi.fn(async () => ({
        rows,
        pending: [{ roleId: 'role-1', name: '角色 1', changes: ['instructions' as const] }]
      }))
    }))
    await act(async () => { buttonByText('应用')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.body.textContent).toContain('只改人设，不会重建会话')
    expect(document.body.textContent).not.toContain('不可恢复')
  })

  it('keeps one line of fact on a row that was rebuilt, and none elsewhere', async () => {
    const withRebuilt = [
      { ...rows[0]!, rebuiltReason: 'capabilities' as const },
      ...rows.slice(1)
    ]
    await render(bridgeOf({ list: vi.fn(async () => ({ rows: withRebuilt, pending: 0 })) }))
    expect(document.querySelector('[data-row-rebuilt="role-1"]')?.textContent)
      .toBe('上次因能力更新重建过，之前那段对话没有保留')
    expect(document.querySelector('[data-row-rebuilt="role-2"]')).toBeNull()
  })

  it('says a platform role cannot be reset yet instead of "this row is gone"', async () => {
    const bridge = bridgeOf({
      reset: vi.fn(async (roleId: string) => ({ roleId, failure: { kind: 'unknown-role', detail: '' } }))
    })
    await render(bridge)
    const row = document.querySelector<HTMLElement>('[data-agent-role="role-7"]')!
    await act(async () => {
      Array.from(row.querySelectorAll('button')).find((button) => button.textContent?.includes('重置'))?.click()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => { dialogButtonByText('重置')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('[data-agent-role="role-7"]')?.textContent).toContain('这只角色暂时不支持重置')
    expect(document.querySelector('[data-agent-role="role-7"]')?.textContent).not.toContain('这一行已经不在了')
  })

  it('shows one full-screen state and no role rows when the configuration cannot be read', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({
        rows: [],
        pending: 0,
        failure: { kind: 'roster-unavailable', detail: 'parse' },
        reconciling: true
      }))
    })
    await render(bridge)

    expect(document.querySelector('[data-agent-roles-unavailable="unreadable"]')).not.toBeNull()
    // 读不出来时我们不知道有哪几行：DOM 里不许有任何角色行（哪怕灰的）
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(0)
    expect(document.body.textContent).toContain('角色配置读不出来，所有角色都受影响')
    // 唯一的出路：名字逐字
    expect(buttonByText('重建角色配置')).toBeDefined()
  })

  it('uses a different sentence when the configuration has not been created yet', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({ rows: [], pending: 0, failure: { kind: 'roster-missing', detail: '' } }))
    })
    await render(bridge)
    expect(document.querySelector('[data-agent-roles-unavailable="missing"]')).not.toBeNull()
    expect(document.body.textContent).toContain('角色配置还没有建立')
    expect(document.body.textContent).not.toContain('角色配置读不出来')
  })

  it('offers exactly one exit in the broken-config state: the rebuild action itself', async () => {
    await render(bridgeOf({
      list: vi.fn(async () => ({ rows: [], pending: 0, failure: { kind: 'roster-unavailable', detail: '' } }))
    }))
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.agent-roles-unavailable button'))
    expect(buttons.map((button) => normalize(button.textContent))).toEqual(['重建角色配置'])
  })

  it('never shows the broken-config state for a normal first launch (no bots, nothing to rebuild)', async () => {
    await render(bridgeOf({ list: vi.fn(async () => ({ rows: [], pending: 0 })) }))
    expect(document.querySelector('[data-agent-roles-unavailable]')).toBeNull()
    expect(document.body.textContent).not.toContain('角色配置读不出来')
    expect(document.body.textContent).not.toContain('角色配置还没有建立')
  })

  it('rebuilds the configuration and comes back to the list, or says why it failed', async () => {
    const calls: string[] = []
    const list = vi.fn(async () => {
      calls.push('list')
      return calls.length === 1
        ? { rows: [] as const, pending: 0, failure: { kind: 'roster-unavailable', detail: '' } }
        : { rows, pending: 0 }
    })
    const bridge = bridgeOf({ list })
    await render(bridge)

    await act(async () => { buttonByText('重建角色配置')?.click() })
    await act(async () => { await Promise.resolve() })
    await act(async () => { await Promise.resolve() })

    expect(bridge.rebuildConfig).toHaveBeenCalledTimes(1)
    // 成功：整屏状态消失、列表回来
    expect(document.querySelector('[data-agent-roles-unavailable]')).toBeNull()
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(13)
  })

  it('shows a named reason and stays clickable when the rebuild itself fails', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({ rows: [], pending: 0, failure: { kind: 'roster-unavailable', detail: '' } })),
      rebuildConfig: vi.fn(async () => ({ ok: false as const, failure: { kind: 'rebuild-io-error', detail: 'io' } }))
    })
    await render(bridge)
    await act(async () => { buttonByText('重建角色配置')?.click() })
    await act(async () => { await Promise.resolve() })

    expect(document.body.textContent).toContain('没能重建角色配置，请再点一次')
    const again = buttonByText('重建角色配置') as HTMLButtonElement | undefined
    expect(again).toBeDefined()
    expect(again?.disabled).toBe(false)
  })

  it('keeps reset disabled and explains why until reconciliation finishes', async () => {
    await render(bridgeOf({ list: vi.fn(async () => ({ rows, pending: 0, reconciling: true })) }))
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(13)
    const note = document.getElementById('agent-roles-reconciling')
    expect(note?.textContent).toContain('正在核对上次的重置')
    const reset = document.querySelector<HTMLButtonElement>('[data-agent-role="role-2"] button')!
    expect(reset.disabled).toBe(true)
    expect(reset.getAttribute('aria-describedby')).toBe('agent-roles-reconciling')
  })

  it('resets only the clicked role when confirmed', async () => {
    const bridge = bridgeOf()
    await render(bridge)
    const row = document.querySelector<HTMLElement>('[data-agent-role="role-3"]')!
    await act(async () => {
      Array.from(row.querySelectorAll('button')).find((button) => button.textContent?.includes('重置'))?.click()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => { dialogButtonByText('重置')?.click() })
    await act(async () => { await Promise.resolve() })


    expect(bridge.reset).toHaveBeenCalledTimes(1)
    expect(bridge.reset).toHaveBeenCalledWith('role-3')
  })

  it('shows the pending bar only when there are differences, and applies after confirmation', async () => {
    const bridge = bridgeOf({ list: vi.fn(async () => ({ rows, pending: 2 })) })
    await render(bridge)
    expect(document.querySelector('[data-agent-roles-pending]')?.textContent).toContain('2')

    await act(async () => { buttonByText('应用')?.click() })
    await act(async () => { await Promise.resolve() })
    await act(async () => { dialogButtonByText('应用')?.click() })
    await act(async () => { await Promise.resolve() })
    expect(bridge.apply).toHaveBeenCalledTimes(1)
  })

  it('names who changed and what, and marks roles that are not in the list below', async () => {
    const bridge = bridgeOf({
      list: vi.fn(async () => ({
        rows,
        pending: [
          { roleId: 'role-3', name: '角色 3', changes: ['tools' as const] },
          { roleId: 'channel-bot', name: '祖师爷', changes: ['instructions' as const] }
        ]
      }))
    })
    await render(bridge)

    const block = document.querySelector('[data-agent-roles-pending]')
    expect(block?.textContent).toContain('角色 3 · 工具清单有变化')
    expect(block?.textContent).toContain('祖师爷 · 人设有更新')
    // 祖师爷不在下面 13 行里：不标出来，读者会去列表里找一只不存在的行
    expect(document.querySelector('[data-pending-role="channel-bot"]')?.textContent).toContain('不在下方列表')
    expect(document.querySelector('[data-pending-role="role-3"]')?.textContent).not.toContain('不在下方列表')
  })

  it('renders nothing at the top when nothing is pending', async () => {
    await render(bridgeOf({ list: vi.fn(async () => ({ rows, pending: [] })) }))
    expect(document.querySelector('[data-agent-roles-pending]')).toBeNull()
  })

  it('shows the in-flight-work reason as a precondition, not a failure', async () => {
    const bridge = bridgeOf({
      reset: vi.fn(async (roleId: string) => ({ roleId, failure: { kind: 'stop-works-failed', detail: '' } }))
    })
    await render(bridge)
    const row = document.querySelector<HTMLElement>('[data-agent-role="role-5"]')!
    await act(async () => {
      Array.from(row.querySelectorAll('button')).find((button) => button.textContent?.includes('重置'))?.click()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => { dialogButtonByText('重置')?.click() })
    await act(async () => { await Promise.resolve() })

    const text = document.querySelector('[data-agent-role="role-5"]')?.textContent ?? ''
    // 界面设计 2026-12-10 定的句子：有前置没满足，不是出错，也不给「再试一次」。
    expect(text).toContain('这个角色手上还有一件在办，先等它回来再重置。')
    expect(text).not.toContain('失败')
  })

  it('keeps a failure on its own row and leaves the others alone', async () => {
    const bridge = bridgeOf({
      reset: vi.fn(async (roleId: string) => ({ roleId, failure: { kind: 'dsh-unavailable', detail: '' } }))
    })
    await render(bridge)
    const row = document.querySelector<HTMLElement>('[data-agent-role="role-2"]')!
    await act(async () => {
      Array.from(row.querySelectorAll('button')).find((button) => button.textContent?.includes('重置'))?.click()
    })
    await act(async () => { await Promise.resolve() })
    await act(async () => { dialogButtonByText('重置')?.click() })
    await act(async () => { await Promise.resolve() })

    expect(document.querySelector('[data-agent-role="role-2"]')?.textContent).toContain('AI 引擎还没起来')
    expect(document.querySelector('[data-agent-role="role-4"]')?.textContent).not.toContain('AI 引擎还没起来')
    expect(document.querySelectorAll('[data-agent-role]')).toHaveLength(13)
  })
})

describe('重置失败码 → 读者那句话', () => {
  it('maps both in-flight reasons to the same precondition sentence, and keeps unknown kinds generic', () => {
    const zh = agentRolesText['zh-CN']
    const sentence = '这个角色手上还有一件在办，先等它回来再重置。'
    // 两个码是同一个前置的两种原因（work 没停 / ask_bot 在飞）：读者要做的动作一样，给他同一句话。
    expect(agentRoleFailureText(zh, 'stop-works-failed')).toBe(sentence)
    expect(agentRoleFailureText(zh, 'ask-bot-in-flight')).toBe(sentence)
    // 认不出的码不冒充知道，回退到「这次没完成」；也不许把码名念给读者。
    expect(agentRoleFailureText(zh, 'some-new-kind')).toBe(zh.failurePrefix)
    expect(agentRoleFailureText(zh, undefined)).toBe(zh.failurePrefix)
    expect(agentRoleFailureText(zh, 'some-new-kind')).not.toContain('some-new-kind')
  })
})
