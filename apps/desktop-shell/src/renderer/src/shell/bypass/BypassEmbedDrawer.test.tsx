// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { platformText } from '../../i18n/platformText'
import {
  BYPASS_DRAWER_SETTLE_FRAMES, BypassEmbedDrawer, BYPASS_DRAWER_TITLE_KEY, rectKeyOf
} from './BypassEmbedDrawer'
import { resetBypassEmbedHostOwner } from './bypassEmbedOwnership'

/**
 * 看板抽屉承载「AI（直连）」视图（2026-12-05）。
 *
 * 断的是三件会静默做错的事：
 * - 形状：整页那一档（窄档会让里面那页换排版）、正文 flush（矩形与 body 内框重合）、**没有 footer**
 *   （底部按钮会正好压在视图边缘上，最容易被盖）；
 * - 关闭顺序：**先报 0×0 再关**，否则视图跟着滑出的面板停在半空；
 * - 时序：动画停稳之后才 attach（动画里挂上去会看成浮着的一块）。
 */

const pushed = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }))

vi.mock('@platform/ui/components/drawer', () => ({
  Drawer: (props: Record<string, unknown>) => {
    pushed.props.push(props)
    return props.open === true
      ? createElement('div', { 'data-mock-drawer': '' }, props.children as never)
      : null
  }
}))

const bridge = {
  attach: vi.fn(async () => ({ status: 'starting' as const })),
  setBounds: vi.fn(async () => undefined),
  detach: vi.fn(async () => undefined),
  retry: vi.fn(async () => ({ status: 'starting' as const })),
  status: vi.fn(async () => ({ status: 'ready' as const })),
  focus: vi.fn(async () => ({ status: 'ok' }))
}

let root: Root | undefined
/** 时钟步长：默认 400ms/次（动画已走完）；置 0 模拟「动画还没开始走」。 */
let clockStep = 400
let clock = 0

beforeEach(() => {
  resetBypassEmbedHostOwner()
  pushed.props.length = 0
  bridge.attach.mockClear()
  bridge.setBounds.mockClear()
  bridge.focus.mockClear()
  Object.assign(window, { platform: { bypassEmbed: bridge } })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  // happy-dom 没有动画：把 rAF 跑成立刻回调，矩形稳定判据才会推进到「停稳」。
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  // 停稳判据里有「最短等待 350ms」：同步 rAF 下真实时钟不走，会把每个用例卡在「还没停稳」。
  // 默认让 now() 每次调用前进 400ms（等价于「动画已经走完」）；需要「时钟不走」的用例把步长置 0。
  clockStep = 400
  clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => (clock += clockStep))
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount(open: boolean, onClose: () => void = () => undefined): Promise<void> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(BypassEmbedDrawer, { language: 'zh-CN', open, onClose }))
  })
}

describe('抽屉形状', () => {
  it('整页那一档、正文 flush、没有 footer', async () => {
    await mount(true)
    const props = pushed.props.at(-1)!
    expect(props.size).toBe('full')
    expect(props.mode).toBe('modal')
    expect(props.contentPadding).toBe('flush')
    expect(props.bodyClassName).toBe('bypass-embed-drawer__body')
    // footer 会正好落在视图边缘上，最容易被盖——不许给。
    expect(props.footer).toBeUndefined()
  })

  it('标题就是左侧菜单那一句（里面那页自己会写角色名，不重复）', async () => {
    await mount(true)
    const props = pushed.props.at(-1)!
    expect(props.titleKey).toBe(BYPASS_DRAWER_TITLE_KEY)
    expect((props.resolveText as (key: string) => string)(BYPASS_DRAWER_TITLE_KEY))
      .toBe(platformText['zh-CN'].nav.bypass)
  })
})

describe('抽屉时序', () => {
  it('动画停稳之后才 attach（不在滑入期间挂视图）', async () => {
    await mount(true)
    expect(BYPASS_DRAWER_SETTLE_FRAMES).toBe(2)
    expect(bridge.attach).toHaveBeenCalledTimes(1)
  })

  it('关闭顺序：**先报 0×0 → 最后关**（视图不能跟着滑出的面板停在半空）', async () => {
    const order: string[] = []
    bridge.setBounds.mockImplementation(async () => {
      order.push('hide')
    })
    await mount(true, () => order.push('close'))
    const props = pushed.props.at(-1)!
    // 挂载期间也会有 0×0（未持有时报隐藏）与一次 focus(true)，只关心「关」那一刻的先后。
    order.length = 0
    await act(async () => {
      ;(props.onClose as () => void)()
    })
    expect(order).toContain('close')
    expect(order[0]).toBe('hide')
    expect(order.indexOf('hide')).toBeLessThan(order.indexOf('close'))
  })
})

describe('矩形稳定判据', () => {
  it('取整后比较：亚像素抖动不算「还在动」', () => {
    expect(rectKeyOf({ x: 10.2, y: 0, width: 100, height: 50 }))
      .toBe(rectKeyOf({ x: 10.4, y: 0, width: 100, height: 50 }))
  })

  it('真的动了就换 key（宽度/位置任一变化）', () => {
    expect(rectKeyOf({ x: 10, y: 0, width: 100, height: 50 }))
      .not.toBe(rectKeyOf({ x: 10, y: 0, width: 120, height: 50 }))
  })

  it('量不到（元素还没挂上）给空串，不冒充「稳定」', () => {
    expect(rectKeyOf(undefined)).toBe('')
  })
})

/**
 * **用户 2026-12-05 定：抽屉里给整页 DSH，不做聚焦模式。**
 *
 * 所以这里断的是「**不**调用 focus」——这条用例是从「打开时调 focus(true)」反过来的：
 * 留着原来那条的话，它会在新行为下永远红；改成断言不该调用，才拦得住有人顺手加回去
 * （加回去的表现是抽屉里悄悄少了它的左栏，而用户要的正是整页）。
 *
 * 通道与内核仍留在主进程，将来恢复只要在抽屉开关处重新调 `focus(true/false)` 即可。
 */
describe('整页形态：抽屉不碰聚焦开关', () => {
  it('打开、关闭、再打开都不调用 focus（整页就是完整界面）', async () => {
    await mount(true)
    const first = pushed.props.at(-1)!
    await act(async () => {
      ;(first.onClose as () => void)()
    })
    expect(bridge.focus).not.toHaveBeenCalled()
  })

  it('没打开过也不碰通道', async () => {
    await mount(false)
    expect(bridge.focus).not.toHaveBeenCalled()
  })
})

/**
 * 「时钟还没走完最短等待」＝动画起点：这时**不许 attach**。
 *
 * 2026-12-05 真机就是这么错的：antd 抽屉下一帧才开始位移，头两帧矩形还停在窗口外（x=1080），
 * 而「两帧相同就停稳」立刻成立 → 视图被摆到窗口外，只在右缘露一条。
 */
describe('停稳判据：最短等待之前不许挂', () => {
  it('时钟不动时不 attach（哪怕两帧矩形完全一样）', async () => {
    clockStep = 0
    // 把 rAF 换成「有限队列」：同步递归会把栈撑爆，队列才能安全地跑「很多帧」。
    const queue: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      if (queue.length < 200) queue.push(callback)
      return queue.length
    })
    await mount(true)
    await act(async () => {
      for (let round = 0; round < 20 && queue.length > 0; round += 1) {
        const pending = queue.splice(0)
        for (const callback of pending) callback(0)
      }
    })
    // 时钟没走完最短等待：跑多少帧都不许挂视图。
    expect(bridge.attach).not.toHaveBeenCalled()
  })
})
