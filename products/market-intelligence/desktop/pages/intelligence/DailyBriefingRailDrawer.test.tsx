// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { DailyBriefingRailDrawer } from './DailyBriefingRailDrawer'
import { leftDrawerWheelAction, RAIL_DRAWER_WIDTH } from './dailyBriefingRailDrawerGesture'

/**
 * 期次列表的左抽屉（用户 2026-12-01：窄档要左侧抽屉，不要上下堆叠）。
 *
 * 这里判三件事，都是这次需求的硬要求：
 * ① 把手**看得见、可聚焦、有可访问名**——手势不可发现，把手是唯一入口；
 * ② 焦点跟着抽屉走（开→抽屉内、关→回把手）；
 * ③ 手势**方向是镜像**的（往右开左抽屉），阈值与横向占比用右抽屉那一份常量。
 */
const text = productText['zh-CN'].pages.intelligence.portal.dashboard.dailyBriefing.limits
const drawerText = { openLabel: text.railDrawerOpen, title: text.railDrawerTitle, closeLabel: text.railDrawerClose }

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function Harness({ open, narrow = false, onOpenChange }: Readonly<{ open: boolean; narrow?: boolean; onOpenChange: (value: boolean) => void }>) {
  // 组件把 `children` 当必填 prop 写；这里直接给 prop，别让 TS 去猜重载。
  return createElement(DailyBriefingRailDrawer, {
    narrow, onOpenChange, open, text: drawerText,
    children: createElement('ul', null, createElement('li', null, '期次行'))
  })
}

async function render(open: boolean, narrow = false) {
  const changes: boolean[] = []
  await act(async () => root.render(createElement(Harness, { open, narrow, onOpenChange: (value: boolean) => { changes.push(value) } })))
  return changes
}

describe('左抽屉的把手是两个档位都有的可发现入口', () => {
  it('把手是一颗真按钮：可聚焦、有可访问名、带展开状态', async () => {
    await render(false)
    const grip = host.querySelector<HTMLButtonElement>('[data-briefing-rail-grip]')!
    expect(grip.tagName).toBe('BUTTON')
    expect(grip.getAttribute('aria-label')).toBe(text.railDrawerOpen)
    expect(grip.getAttribute('aria-expanded')).toBe('false')
    grip.focus()
    expect(document.activeElement).toBe(grip)
  })

  it('窄档与宽档都渲染把手（宽档也允许临时收起列表）', async () => {
    await render(false, false)
    expect(host.querySelector('[data-briefing-rail-grip]')).not.toBeNull()
    await render(false, true)
    expect(host.querySelector('[data-briefing-rail-grip]')).not.toBeNull()
  })

  it('关着时抽屉里没有 dialog 角色（不然别的弹窗查 [role="dialog"] 会撞上它）', async () => {
    await render(false)
    const drawer = host.querySelector('[data-briefing-rail-drawer]')!
    expect(drawer.getAttribute('role')).toBeNull()
    expect(drawer.getAttribute('aria-hidden')).toBe('true')
  })
})

describe('列表只挂一次、宽档关着时就是左栏', () => {
  it('关着时列表仍在树上（宽档那一栏就是它），且只出现一份', async () => {
    await render(false, false)
    expect(host.querySelectorAll('.mi-daily-briefing__rail-drawer-body').length).toBe(1)
    const items = [...host.querySelectorAll('li')].filter((node) => node.textContent === '期次行')
    expect(items.length).toBe(1)
  })

  it('开着时还是同一份，不会被挂到第二处', async () => {
    await render(true, false)
    const items = [...host.querySelectorAll('li')].filter((node) => node.textContent === '期次行')
    expect(items.length).toBe(1)
  })

  it('关着时抽屉的标题行不占位（宽档关着就是一栏列表，不该多一行标题）', async () => {
    await render(false, false)
    expect(host.querySelector('[data-briefing-rail-drawer]')!.getAttribute('data-open')).toBe('false')
  })
})

describe('焦点跟着抽屉走', () => {
  it('打开后焦点进抽屉（关闭键），关掉后回到把手', async () => {
    await render(true)
    const close = host.querySelector<HTMLButtonElement>('.mi-daily-briefing__rail-drawer-head button')!
    expect(document.activeElement).toBe(close)
    await render(false)
    const grip = host.querySelector<HTMLButtonElement>('[data-briefing-rail-grip]')!
    expect(document.activeElement).toBe(grip)
  })

  it('Esc 关闭', async () => {
    const changes = await render(true)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(changes).toEqual([false])
  })

  it('窄档点遮罩关闭；宽档没有遮罩（是让位，不是模态）', async () => {
    const narrowChanges = await render(true, true)
    await act(async () => { host.querySelector<HTMLElement>('[data-briefing-rail-scrim]')!.click() })
    expect(narrowChanges).toEqual([false])
    await render(true, false)
    expect(host.querySelector('[data-briefing-rail-scrim]')).toBeNull()
  })
})

describe('手势方向是镜像的：往右滑开左抽屉', () => {
  const wheelOpen = (deltas: readonly number[], open = false) => {
    let session: ReturnType<typeof leftDrawerWheelAction>['session']
    let action: ReturnType<typeof leftDrawerWheelAction>['action'] = 'none'
    let now = 0
    for (const deltaX of deltas) {
      now += 20
      const decision = leftDrawerWheelAction(session, { deltaX, deltaY: 0, now, open })
      session = decision.session
      action = decision.action
    }
    return action
  }

  it('往右（手指往右滑 = deltaX < 0，与右抽屉同一口径）累计到 40 才开；39 不开', () => {
    expect(wheelOpen([-13, -13, -13])).toBe('none')
    expect(wheelOpen([-13, -13, -14])).toBe('open')
  })

  it('往左滑不许开左抽屉（那是右抽屉的方向）：单次 +40 也不许开', () => {
    expect(wheelOpen([20, 20, 20])).toBe('none')
    expect(wheelOpen([40])).toBe('none')
  })

  it('开着时往左滑收起', () => {
    expect(wheelOpen([20, 20], true)).toBe('close')
    expect(wheelOpen([-20, -20], true)).toBe('none')
  })

  it('竖直为主不算手势（页面照常滚）', () => {
    let session: ReturnType<typeof leftDrawerWheelAction>['session']
    let action: ReturnType<typeof leftDrawerWheelAction>['action'] = 'none'
    for (const index of [1, 2, 3]) {
      const decision = leftDrawerWheelAction(session, { deltaX: -10, deltaY: 30, now: index * 20, open: false })
      session = decision.session
      action = decision.action
    }
    expect(action).toBe('none')
  })
})

describe('抽屉宽与档位', () => {
  it('宽取平台抽屉的 narrow 档 420，不拿正文栏上限当档位', () => {
    expect(RAIL_DRAWER_WIDTH).toBe(420)
  })
})
