// @vitest-environment happy-dom
/**
 * 首页正文的**行为**判据：名字与状态来自快照、状态词来自文案表、两个动作语义不可用。
 *
 * 这些断言各有一个反向可能：
 *  - 把角色名写死在组件里 → 换一份快照仍然出现旧名字，这条会红；
 *  - 状态词拼在数据里 → 切到 en-US 不跟着变，这条会红；
 *  - 动作按钮可点 → `disabled` 断言红。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { platformText } from '../../i18n/platformText'
import { HomePage } from './HomePage'
import type { ResolvedHomeScreen } from './homeScreenText'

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
})

const SNAPSHOT: ResolvedHomeScreen = {
  title: '总览',
  terminalTitle: 'shell · demo',
  terminalIntro: [{ text: 'boot · demo' }],
  duty: { label: '值守 · 演示', facts: ['今日 —', '最近 —', '失败 —'] },
  usage: { title: '用量', meta: '演示 · 今日' },
  roles: [
    { id: 'alpha', kind: 'lead', name: '甲', roleTitle: '调度', status: 'active', accent: '#3dfff0', ordinal: '01' },
    { id: 'beta', kind: 'member', name: '乙', roleTitle: '观察', status: 'offline', accent: '#8b6bff' },
    { id: 'gamma', kind: 'member', name: '丙', roleTitle: '值守', status: 'active', accent: '#ffd36b', ordinal: '02' }
  ],
  tasks: [
    {
      id: 't1',
      day: '2026-12-16',
      actorName: '甲 · 调度',
      actorId: 'alpha',
      job: '派工',
      time: '09:05',
      badge: '已完成',
      title: '示例任务',
      note: '示例说明'
    }
  ],
  flows: [{ kind: 'dispatch', from: 'alpha', to: 'beta', label: '派工', title: '示例派工' }]
}

async function render(language: 'zh-CN' | 'en-US'): Promise<string> {
  await act(async () => {
    root?.render(createElement(HomePage, { language, screen: SNAPSHOT }))
  })
  return container?.textContent ?? ''
}

describe('HomePage', () => {
  it('名字、身份、记录都按快照渲染（组件里没有第二份）', async () => {
    const text = await render('zh-CN')
    expect(text).toContain('总览')
    expect(text).toContain('甲')
    expect(text).toContain('观察')
    expect(text).toContain('甲 · 调度')
    expect(text).toContain('示例任务')
    // 角色与岗位只列 member 岗位：lead 固定角色不在这一栏占卡（2 张卡，不是 3）。
    expect(text).toContain(`${platformText['zh-CN'].home.panels.roles} ${platformText['zh-CN'].home.panels.rolesCount.replace('{count}', '2')}`)
    const cards = [...(container?.querySelectorAll('.mbh-card') ?? [])].map((node) => node.textContent)
    expect(cards).toHaveLength(2)
    expect(cards.join('|')).not.toContain('甲')
  })

  it('状态词来自文案表：同一条数据切语言后跟着变（不是数据里写死的）', async () => {
    const zh = await render('zh-CN')
    expect(zh).toContain(platformText['zh-CN'].home.status.active)
    expect(zh).toContain(platformText['zh-CN'].home.status.offline)

    const en = await render('en-US')
    expect(en).toContain(platformText['en-US'].home.status.active)
    expect(en).toContain(platformText['en-US'].home.status.offline)
    expect(en).not.toContain(platformText['zh-CN'].home.status.active)
  })

  it('真实模式没有产品声明时不画页头按钮（不画永久灰按钮）', async () => {
    await render('zh-CN')
    expect(container?.querySelectorAll('.mbh-actions button')).toHaveLength(0)
  })

  it('真实模式把页头槽位原样交给产品组件（壳不给业务 props，也不包额外按钮）', async () => {
    await act(async () => {
      root?.render(createElement(HomePage, {
        language: 'zh-CN',
        screen: SNAPSHOT,
        headerActions: createElement('button', { type: 'button', className: 'mbh-stub-action' }, '产品动作')
      }))
    })
    expect(container?.querySelectorAll('.mbh-actions .ant-btn')).toHaveLength(0)
    expect(container?.querySelector('.mbh-stub-action')?.textContent).toBe('产品动作')
  })

  it('头部只剩 ACTIVE 一枚药丸（用户 2026-12-17 要求去掉「演示动画 · 非线上实时」）', async () => {
    await render('zh-CN')
    expect(container?.querySelector('.mbh-pill.is-live')?.textContent).toBe(platformText['zh-CN'].home.pills.live)
  })

  it('页头不再有强调字、拓扑读数行与两处 HUD（用户 2026-12-17 要求删掉装饰信息）', async () => {
    await render('zh-CN')
    expect(container?.querySelector('.mbh-brand h1 em')).toBeNull()
    expect(container?.querySelector('.mbh-sub')).toBeNull()
    expect(container?.querySelector('.mbh-hud')).toBeNull()
    // 标题本身保留。
    expect(container?.querySelector('.mbh-brand h1')?.textContent).toBe('总览')
  })

  it('zsh 终端可聚焦、role=region、可访问名取现有终端标题（不用 role=log）', async () => {
    await render('zh-CN')
    const terminal = container?.querySelector('.mbh-term')
    expect(terminal?.getAttribute('tabindex')).toBe('0')
    expect(terminal?.getAttribute('aria-label')).toBe('shell · demo')
    expect(terminal?.getAttribute('role')).toBe('region')
    expect(terminal?.getAttribute('role')).not.toBe('log')
    const region = container?.querySelector('[role="region"][aria-label="shell · demo"]')
    expect(region).toBe(terminal)
    // 空态文字仍由数据决定（这张快照有 1 行，不画空态）。
    expect(container?.querySelector('.mbh-term-empty')).toBeNull()
  })

  it('任务列表无可见任务但隐藏了固定角色记录：显示一行说明且不画空态卡；真没有记录仍画空态', async () => {
    await act(async () => {
      root?.render(createElement(HomePage, {
        language: 'zh-CN',
        screen: { ...SNAPSHOT, tasks: [], tasksHiddenFixedRoles: true }
      }))
    })
    expect(container?.querySelector('.mbh-tasks-fixed-role-note')?.textContent)
      .toBe(platformText['zh-CN'].home.panels.tasksFixedRoleOnly)
    expect(container?.querySelector('.mbh-tasks .state-view')).toBeNull()

    await act(async () => {
      root?.render(createElement(HomePage, { language: 'zh-CN', screen: { ...SNAPSHOT, tasks: [] } }))
    })
    expect(container?.querySelector('.mbh-tasks-fixed-role-note')).toBeNull()
    expect(container?.querySelector('.mbh-tasks .state-view')).not.toBeNull()
  })

  it('角色卡是真实 button：aria-pressed/可访问名/选中态用 is-selected；点击切换回调', async () => {
    const onToggleRole = vi.fn()
    await act(async () => {
      root?.render(createElement(HomePage, {
        language: 'zh-CN',
        screen: SNAPSHOT,
        selectedRoleId: 'beta',
        onToggleRole
      }))
    })
    const cards = [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-card') ?? [])]
    expect(cards).toHaveLength(2)
    const beta = cards.find((node) => node.querySelector('.mbh-cn')?.textContent === '乙')!
    const gamma = cards.find((node) => node.querySelector('.mbh-cn')?.textContent === '丙')!
    expect(beta.tagName).toBe('BUTTON')
    expect(beta.getAttribute('aria-pressed')).toBe('true')
    expect(beta.getAttribute('aria-label')).toBe('按角色筛选：乙')
    expect(beta.classList.contains('is-selected')).toBe(true)
    expect(gamma.getAttribute('aria-pressed')).toBe('false')
    expect(gamma.classList.contains('is-selected')).toBe(false)
    act(() => { beta.click() })
    expect(onToggleRole).toHaveBeenCalledWith('beta')
    act(() => { gamma.click() })
    expect(onToggleRole).toHaveBeenCalledWith('gamma')
  })

  it('日期标题显示 DSH 全天总用量；加载中省略、缺键/读不到显示读不到、真零显示 0；独立用量行不再出现', async () => {
    const screen: ResolvedHomeScreen = {
      ...SNAPSHOT,
      usage: { title: '今日用量 — 9.99M tok', meta: '现在 2 个角色在干活 · 2026-12-25' },
      tasks: [
        { ...SNAPSHOT.tasks[0]!, id: 't1', day: '2026-12-24', tokenLabel: '1.50k tok' },
        { ...SNAPSHOT.tasks[0]!, id: 't2', day: '2026-12-24', tokenLabel: '2.00k tok' },
        { ...SNAPSHOT.tasks[0]!, id: 't3', day: '2026-12-25' }
      ]
    }
    const renderWith = async (dshUsage?: Readonly<{ status: 'loading' } | { status: 'ready'; byDay: Readonly<Record<string, Readonly<{ totalTokens: number; calls: number }>>> } | { status: 'unavailable'; reasonCode: string }>) => {
      await act(async () => {
        root?.render(createElement(HomePage, {
          language: 'zh-CN',
          screen,
          ...(dshUsage === undefined ? {} : { dshUsage })
        }))
      })
    }
    const titleTexts = (): string[] => [...(container?.querySelectorAll('.mbh-day-title') ?? [])].map((node) => node.textContent ?? '')

    await renderWith({ status: 'loading' })
    expect(container?.querySelector('.mbh-task-head')).toBeNull()
    expect(container?.querySelector('.mbh-day-dsh')).toBeNull()
    expect(titleTexts()[0]).toContain('2026-12-24')
    expect(titleTexts()[0]).toContain('2 条')
    expect(titleTexts()[0]).not.toContain('tok')

    await renderWith({
      status: 'ready',
      byDay: {
        '2026-12-24': { totalTokens: 457335379, calls: 12 },
        '2026-12-25': { totalTokens: 0, calls: 0 }
      }
    })
    expect(titleTexts()[0]).toContain('· DSH 全天（全部会话 + 记忆整理）')
    expect(titleTexts()[0]).toContain('457.34M tok')
    expect(titleTexts()[0]).not.toContain('任务合计')
    expect(titleTexts()[1]).toContain('0 tok')
    // 任务卡自己的 token 标签保持不动。
    expect(container?.querySelector('.mbh-task .mbh-tok')?.textContent).toBe('1.50k tok')
    expect(container?.textContent).not.toContain('今日用量 —')
    expect(container?.textContent).not.toContain('现在 2 个角色在干活')

    await renderWith({ status: 'ready', byDay: { '2026-12-24': { totalTokens: 9, calls: 1 } } })
    expect(titleTexts()[1]).toContain('读不到')
    expect(titleTexts()[1]).not.toContain('0 tok')

    await renderWith({ status: 'unavailable', reasonCode: 'usage-db-missing' })
    expect(titleTexts()[0]).toContain('读不到')
    expect(titleTexts()[0]).not.toContain('0 tok')
  })

  it('zsh 标题与空态文案为最近 24 小时（中英同步）', () => {
    expect(platformText['zh-CN'].home.terminal.title).toContain('最近 24 小时')
    expect(platformText['zh-CN'].home.terminal.empty).toContain('最近 24 小时')
    expect(platformText['en-US'].home.terminal.title).toContain('last 24 hours')
    expect(platformText['en-US'].home.terminal.empty).toContain('last 24 hours')
  })

})
