// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Drawer, DRAWER_SIZES, type DrawerProps } from './Drawer'
import { DRAWER_CLOSE_KEY, resolveDrawerText } from './drawerText'

/**
 * `min(420px, 94vw)` 这类值在 happy-dom 里会被样式解析器丢掉，量 `style.width` 只会得到空串。
 * 所以把传给 antd `Drawer` 的 props 拦下来断言，同时照常渲染真正的组件——DOM 行为照样测。
 */
const passedProps: Record<string, unknown>[] = []
vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>()
  const RealDrawer = actual.Drawer
  return {
    ...actual,
    Drawer: (props: Record<string, unknown>) => {
      passedProps.push(props)
      return <RealDrawer {...(props as React.ComponentProps<typeof RealDrawer>)} />
    }
  }
})

const source = readFileSync(join(__dirname, 'Drawer.tsx'), 'utf8')
const css = readFileSync(join(__dirname, 'drawer.css'), 'utf8')

/** 测试只证明「键被解析」，不替调用方造句。 */
const key = (value: string): string => value

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

function props(overrides: Partial<DrawerProps> = {}): DrawerProps {
  return {
    open: true,
    onClose: () => undefined,
    mode: 'modal',
    size: 'narrow',
    titleKey: 'ui.test.title',
    resolveText: key,
    children: <p data-body>content</p>,
    ...overrides
  } as DrawerProps
}

async function mount(overrides: Partial<DrawerProps> = {}): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<Drawer {...props(overrides)} />)
  })
  return host
}

function wrapper(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.ant-drawer-content-wrapper')
}

describe('Drawer 的 destroyOnHidden 透传', () => {
  it('不传就不发：我们没有偷偷改 antd 的默认行为', async () => {
    passedProps.length = 0
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    act(() => {
      root!.render(
        <Drawer mode="modal" open onClose={() => undefined} size="narrow" titleKey="ui.test.title" resolveText={key}>
          <span data-probe="content">content</span>
        </Drawer>
      )
    })

    // antd 的面板走 portal、且首帧后才挂载，flush 一次再断言「开着的时候内容在」。
    await act(async () => {
      await Promise.resolve()
    })

    expect(passedProps.every((props) => !('destroyOnHidden' in props))).toBe(true)
    // 面板挂在 body 的 portal 里，不在我们自己的 host 下。
    expect(document.body.querySelector('[data-probe="content"]')).not.toBeNull()
  })

  it('传 true 时原样交给 antd，关闭后子树被卸载', () => {
    passedProps.length = 0
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    const render = (open: boolean): void => {
      act(() => {
        root!.render(
          <Drawer
            mode="modal"
            open={open}
            onClose={() => undefined}
            size="narrow"
            titleKey="ui.test.title"
            resolveText={key}
            destroyOnHidden>
            <span data-probe="content">content</span>
          </Drawer>
        )
      })
    }

    render(true)
    expect(passedProps.at(-1)?.destroyOnHidden).toBe(true)
    expect(document.body.querySelector('[data-probe="content"]')).not.toBeNull()

    render(false)
    // 断言子节点是否存在，不断言 antd 内部类名——后者等于把实现细节写进我们的测试。
    expect(document.body.querySelector('[data-probe="content"]')).toBeNull()
  })
})

/**
 * `push` 读的是**被推的那一层**自己的值，不是子层的：嵌套抽屉打开时 `rc-drawer` 只调
 * `parentContext.push()`，置的是**父层**的 `pushed`，位移量取父层自己的 `pushDistance`。
 * 所以 `push={false}` 写在父层才有用，写在子层只影响子层自己的子抽屉。
 *
 * 断的是真实结果——父层被不被推开——而不是「prop 有没有转发下去」：转发漏了，界面就是
 * 「打开详情，主抽屉自己往左挪 180」，那才是这条要拦的东西。
 */
describe('Drawer 的 push：位移由被推的那一层自己决定', () => {
  /** 父层放在右缘（默认），子层左置：两者用根类名区分，断言拿父层的 wrapper。 */
  async function mountNested(outerPush?: false): Promise<void> {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => {
      root!.render(
        <Drawer
          mode="modal"
          open
          onClose={() => undefined}
          size="large"
          titleKey="ui.test.title"
          resolveText={key}
          {...(outerPush === undefined ? {} : { push: outerPush })}>
          <Drawer mode="modal" open onClose={() => undefined} size="narrow" side="left" titleKey="ui.test.title" resolveText={key}>
            <span data-probe="inner">detail</span>
          </Drawer>
        </Drawer>
      )
    })
    // 子层挂载后在 effect 里通知父层「推一下」，父层因此重渲染一次才带上位移。
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      await Promise.resolve()
    })
  }

  const outerWrapper = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('.ant-drawer.drawer--right')?.querySelector<HTMLElement>('.ant-drawer-content-wrapper') ?? null

  it('父层没写 push 时，子层一开就按 antd 默认把它推开 180px', async () => {
    await mountNested()

    expect(outerWrapper()?.style.transform).toBe('translateX(-180px)')
  })

  it('push 写在被推的父层上才生效，零位移', async () => {
    await mountNested(false)

    // `pushed && pushDistance` 里距离为 0 就不写 transform——父层原地不动。
    expect(outerWrapper()?.style.transform ?? '').toBe('')
    expect(document.body.querySelector('[data-probe="inner"]')).not.toBeNull()
  })
})

/**
 * 正文类名是**挂载点**，不是第二套内距（`#44`：日历要挂 `container-type`，却只能挂在
 * `.ant-drawer-body` 这个 antd 内部类名上——antd 改一次，容器就静默消失）。
 */
describe('Drawer 的正文类名挂载点', () => {
  it('puts the caller class on the body node', async () => {
    await mount({ bodyClassName: 'probe-body-mount' })

    const body = document.querySelector<HTMLElement>('.ant-drawer-body')
    expect(body).not.toBeNull()
    expect(body?.classList.contains('probe-body-mount')).toBe(true)
    // 只落在正文这一处：头与页脚不跟着多一类，它们各有各的规则。
    expect(document.querySelectorAll('.probe-body-mount')).toHaveLength(1)
  })

  it('sends no classNames at all when the caller passes none', async () => {
    await mount()

    // 不传＝不发：antd 收到的 props 里没有 `classNames`，正文节点的类名与今天完全一致。
    expect(passedProps.at(-1)).toBeDefined()
    expect('classNames' in passedProps.at(-1)!).toBe(false)
    expect(document.querySelector<HTMLElement>('.ant-drawer-body')?.className).toBe('ant-drawer-body')
  })

  it('takes a class name only, never a style twin', () => {
    // 「只给类名、不给 style」是这条口子的边界：给样式就等于允许调用方改正文内距，
    // 而内距只该有两个来源（`--default` 16px 与 `--flush` 0）。
    expect(source).toMatch(/bodyClassName\?:\s*string/)
    expect(source).not.toMatch(/bodyStyle\s*[:=?]/)
    expect(source).not.toMatch(/bodyClassName\?:\s*React\.CSSProperties/)
  })
})

describe('Drawer', () => {
  it('offers four sizes and no fifth', () => {
    expect(DRAWER_SIZES).toEqual(['narrow', 'large', 'wide', 'full'])
  })

  it('measures each size from the one table, capped at 94vw', async () => {
    const expected: Record<string, string> = {
      narrow: 'min(420px, 94vw)',
      large: 'min(640px, 94vw)',
      wide: 'min(860px, 94vw)',
      full: 'min(1280px, 94vw)'
    }

    for (const [size, width] of Object.entries(expected)) {
      passedProps.length = 0
      await mount({ size: size as DrawerProps['size'] })
      expect(passedProps.at(-1)?.width).toBe(width)
      expect(wrapper()).not.toBeNull()
      await act(async () => root?.unmount())
      root = undefined
      document.body.replaceChildren()
    }
  })

  it('gives the close control one platform key, not a per-call sentence', async () => {
    await mount()

    const close = document.querySelector<HTMLButtonElement>('.ant-drawer-extra button')
    expect(close).not.toBeNull()
    // 关闭键的名字由组件自己的文案表给，不经过调用方的 `resolveText`——那条路会把未知键解析成空串。
    expect(close?.getAttribute('aria-label')).toBe(resolveDrawerText('zh-CN', DRAWER_CLOSE_KEY))
    expect(close?.getAttribute('aria-label')).toBe('关闭抽屉')
  })

  it('calls onClose from the close control', async () => {
    const onClose = vi.fn()
    await mount({ onClose })

    const close = document.querySelector<HTMLButtonElement>('.ant-drawer-extra button')!
    await act(async () => {
      close.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renders no footer row at all when the caller passes none', async () => {
    await mount()
    expect(document.querySelector('.ant-drawer-footer')).toBeNull()
  })

  it('renders the footer the caller passes, word for word', async () => {
    await mount({ footer: <button type="button">Save</button> })
    expect(document.querySelector('.ant-drawer-footer')?.textContent).toBe('Save')
  })

  it('keeps the mask on modal and drops it on inline, with no boolean prop for it', async () => {
    await mount()
    expect(document.querySelector('.ant-drawer-mask')).not.toBeNull()

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    await mount({ mode: 'inline' })
    expect(document.querySelector('.ant-drawer-mask')).toBeNull()
  })

  it('closes a modal drawer when its mask is clicked', async () => {
    // 遮罩可关闭是浮层的基本预期，也是 antd 的默认；契约里**没有** `mask` / `maskClosable` 口子，
    // 所以调用方关不掉它，坏了也只能靠这条用例发现（2026-11-26：真机上点遮罩不关，之前一条都没有）。
    const onClose = vi.fn()
    await mount({ onClose })
    expect(passedProps.at(-1)?.maskClosable).toBe(true)

    const mask = document.querySelector<HTMLElement>('.ant-drawer-mask')
    expect(mask).not.toBeNull()
    await act(async () => {
      mask!.click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes a modal drawer on Escape, through the same path antd uses', async () => {
    const onClose = vi.fn()
    await mount({ onClose })
    // 键盘关闭同样没有口子：浮层必须能按 Esc 关。
    expect(passedProps.at(-1)?.keyboard).toBe(true)

    const panel = document.querySelector('.ant-drawer-content')
    expect(panel).not.toBeNull()
    // rc-drawer 在面板上听 `keydown` 并读 `keyCode`；happy-dom 不替我们填这个旧字段。
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    Object.defineProperty(event, 'keyCode', { value: 27 })
    await act(async () => {
      panel!.dispatchEvent(event)
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('opens a modal drawer on the left when asked, with the same mask and the same close paths', async () => {
    // 2026-11-26 架构师裁定：`side` 是几何轴、`mode` 是语义轴，两者正交。左置浮层 antd 原生支持，
    // 平台侧没有任何规则依赖朝向右。这条钉「放开之后遮罩与关闭一条不少」。
    const onClose = vi.fn()
    await mount({ mode: 'modal', side: 'left', onClose })
    expect(passedProps.at(-1)?.placement).toBe('left')
    // 朝向同时落在我们自己的根类名上：调用方不必去写 `.ant-drawer-left` 这个内部类。
    expect(document.querySelector('.ant-drawer')?.className).toContain('drawer--left')
    expect(document.querySelector('.ant-drawer-left')).not.toBeNull()
    const mask = document.querySelector<HTMLElement>('.ant-drawer-mask')
    expect(mask).not.toBeNull()
    await act(async () => {
      mask!.click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps the inline contract under left: no mask, no portal, Esc still from the document', async () => {
    const onClose = vi.fn()
    await mount({ mode: 'inline', side: 'left', onClose })
    expect(passedProps.at(-1)?.placement).toBe('left')
    expect(passedProps.at(-1)?.getContainer).toBe(false)
    expect(document.querySelector('.ant-drawer')?.className).toContain('drawer--left')
    // 语义轴一个字节没动：流内面板仍无遮罩、仍不抢焦点，Esc 仍走文档监听。
    expect(document.querySelector('.ant-drawer-mask')).toBeNull()
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes only the top drawer on one Escape when two modal drawers are stacked', async () => {
    // 产品侧确实在叠（事件详情放在指标抽屉里面）。happy-dom 没有焦点陷阱，所以这条钉的是
    // **modal 这条路径没有 document 级 Esc 监听**：一次 Esc 只落在它被派发的那一层。
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(
        <Drawer mode="modal" open onClose={outerClose} size="large" titleKey="ui.test.outer" resolveText={key}>
          <Drawer mode="modal" open onClose={innerClose} size="narrow" side="left" titleKey="ui.test.inner" resolveText={key}>
            <span data-inner>inner</span>
          </Drawer>
        </Drawer>
      )
    })
    await act(async () => {
      await Promise.resolve()
    })

    const innerPanel = document.querySelector('[data-inner]')?.closest('.ant-drawer-content')
    expect(innerPanel).not.toBeNull()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    Object.defineProperty(event, 'keyCode', { value: 27 })
    await act(async () => {
      innerPanel!.dispatchEvent(event)
    })
    expect(innerClose).toHaveBeenCalledTimes(1)
    expect(outerClose).not.toHaveBeenCalled()
  })

  it('does not claim aria-modal on an inline panel, and keeps it on the modal one', async () => {
    // 流内面板无遮罩、不锁焦点、背景照样能操作，`aria-modal="true"` 却在对读屏说「其余内容
    // 不可用」——与事实相反，读屏用户会被卡在面板里（2026-11-11 用到 `inline` 时量到）。
    // `role="dialog"` 留着：它确实是一块有名字的面板区域，只是不是模态。
    await mount({ mode: 'inline' })
    const inlinePanel = document.querySelector('.ant-drawer-content')
    expect(inlinePanel?.getAttribute('role')).toBe('dialog')
    expect(inlinePanel?.getAttribute('aria-modal')).toBeNull()

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    // 浮层反过来：它真的锁住其余内容，这句话必须还在。
    await mount()
    expect(document.querySelector('.ant-drawer-content')?.getAttribute('aria-modal')).toBe('true')
  })

  it('opens an inline panel without moving focus, and closes it on Escape from anywhere', async () => {
    // 改之前这条是红的：inline 走 antd 默认 autoFocus、又关掉了 keyboard，
    // 于是「焦点被拽进面板」且「按 Esc 毫无反应」——两个毛病一起被这条钉住。
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const onClose = vi.fn()
    await mount({ mode: 'inline', onClose })

    // ① 打开不移动焦点：读者正在页面上操作，把他拽进面板就是丢位置。
    expect(document.activeElement).toBe(trigger)
    // 也不许偷偷换一种写法：antd 收到的是显式的 autoFocus=false。
    expect(passedProps.at(-1)?.autoFocus).toBe(false)

    // ② 焦点在面板外面，Esc 仍要关得掉。
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)

    // ③ 关闭后焦点仍然在原处（没进过面板，也就没有「还回去」这回事）。
    expect(document.activeElement).toBe(trigger)
  })

  it('leaves modal focus behaviour exactly to antd', async () => {
    await mount()
    // 浮层不传 autoFocus：锁焦点、Esc 都归 antd，我们不在这里改第二个模式的行为。
    expect(passedProps.at(-1)?.autoFocus).toBeUndefined()
  })

  it('puts the action slot left of the close control, and keeps the title first', async () => {
    const host = await mount({
      titleExtra: <span data-title-extra>?</span>,
      actions: <button data-actions type="button">send</button>
    })

    const header = document.querySelector('.ant-drawer-header')
    expect(header).not.toBeNull()
    const html = header?.innerHTML ?? ''
    // 顺序固定：标题 → 标题旁解释 → 右端动作 → 关闭。
    // 分组节点本身先出现，动作在分组里、关闭在动作之后：顺序按开标签算。
    const order = ['drawer__title-row', 'data-title-extra', 'drawer__header-actions', 'data-actions'].map((marker) =>
      html.indexOf(marker)
    )
    expect(order.every((index) => index > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // 动作槽在关闭键**左侧**：同一个分组里，动作在前、关闭在后。
    const group = document.querySelector('.drawer__header-actions')
    expect(group?.lastElementChild?.tagName).toBe('BUTTON')
    expect(group?.querySelector('[data-actions]')).not.toBeNull()
    void host
  })

  it('never lets the title push the close control', () => {
    // 缩短优先级 关闭键 > 动作 > 标题：关闭键所在分组 `flex: none`，标题可缩且有 `min-width: 0`。
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).toMatch(/\.drawer__header-actions\s*\{[^}]*flex:\s*none/)
    expect(rules).toMatch(/\.drawer__title-row\s*\{[^}]*flex:\s*1 1 auto/)
    expect(rules).toMatch(/\.drawer__title-row\s*\{[^}]*min-width:\s*0/)
  })

  it('caps the action at 45% of the header, not of its own content-sized group', () => {
    // 2026-11-08 退回重做：`max-width: 45%` 挂在 `flex: none` 的分组里，百分比对宽度未定的盒子
    // 会先按内容算，于是上限成了「分组宽 × 45%」，分组却保留未压缩的宽度——关闭键被推到中间
    // （602px 头实测 ✕ 距右缘 148.7px）。所以参照物必须是**头**：头声明容器，上限用 `cqw`。
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).toMatch(/\.drawer \.ant-drawer-header\s*\{[^}]*container-type:\s*inline-size/)
    expect(rules).toMatch(/\.drawer__actions\s*\{[^}]*max-width:\s*45cqw/)
    // 反向：一旦退回裸百分比，参照物又变回分组，这条必须红。
    expect(rules).not.toMatch(/\.drawer__actions\s*\{[^}]*max-width:\s*\d+%/)
    expect(rules).toMatch(/\.drawer__actions\s*\{[^}]*flex:\s*0 0 auto/)
    // 槽内文字自己有省略号：槽是通用的，里面放什么由调用方决定。
    expect(rules).toMatch(/\.drawer__actions\s*>\s*\*\s*\{[^}]*text-overflow:\s*ellipsis/)
    // 动作槽与关闭键之间的 12px 写在组件里，不是调用方传的。
    expect(rules).toMatch(/\.drawer__header-actions\s*\{[^}]*gap:\s*12px/)
  })

  it('keeps the close control as the last element of the unsqueezed group', async () => {
    await mount({ actions: <button data-actions type="button">send</button> })
    // happy-dom 不做布局，这里**证明不了**「✕ 距右缘 ≤1px」。所以只断言能机械判的两件事：
    // 关闭键是分组里最后一个元素（`flex: none` 的分组本身不被压缩），以及上限的参照物是头。
    // 真实数值由浏览器量：`docs-private/05-desktop/ui-audit/evidence/drawer/measure-header-slot.html`
    // 在 602px 长文案下实测 ✕ 距右缘 0px、动作 270.9（=602×45%）、间距 12；退回裸百分比时同页量到 148.7px。
    const group = document.querySelector('.drawer__header-actions')
    expect(group).not.toBeNull()
    expect(group?.lastElementChild?.tagName).toBe('BUTTON')

    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '')
    expect(rules).toMatch(/\.drawer__header-actions\s*\{[^}]*flex:\s*none/)
  })

  it('takes no gap or width for the slot: the caller cannot resize the header', () => {
    // 一旦开了「调用方传间距」，两个调用点就会传 8 和 16，平台这边就没有比例可言了。
    expect(source).not.toMatch(/actionsGap|actionsWidth|actionsStyle|actionsClassName/)
    expect(source).toMatch(/actions\?:\s*ReactElement/)
    // 12 是组件自己的决定，写死在样式里，不是变量、不是 prop。
    expect(css).toMatch(/gap:\s*12px/)
  })

  it('takes the title from a key, never from a sentence', async () => {
    await mount()
    expect(document.querySelector('.drawer__title')?.textContent).toBe('ui.test.title')
    expect(source).not.toMatch(/title:\s*string/)
  })

  it('names a headless drawer instead of leaving an unnamed dialog', async () => {
    await mount({ header: 'none', ariaLabelKey: 'ui.test.aria' } as Partial<DrawerProps>)
    expect(document.querySelector('.drawer__sr-only')?.textContent).toBe('ui.test.aria')
  })

  it('rejects a titleExtra on a headless drawer', () => {
    // 留档用：`@ts-expect-error` 在 platform 的测试里不参与 `tsc`（§15），真正的证据是
    // 调用点的 typecheck 变红。`side` 对 modal 的判据搬去了 `DrawerShape.test.ts`（`.ts` 才会真被检查）。
    // @ts-expect-error 无头抽屉没有标题行，`titleExtra` 无处可放。
    const extraOnHeadless: DrawerProps = { open: true, onClose: () => undefined, size: 'narrow', mode: 'modal', header: 'none', ariaLabelKey: 'ui.test.aria', titleExtra: null, resolveText: key, children: null }

    expect(extraOnHeadless).toBeDefined()
  })

  it('takes no width, style, styles, mask or closable escape hatch', () => {
    // 契约 §3：这些口子扫到即红，不靠 `@ts-expect-error`（那在测试文件里不跑）。
    for (const escape of ['width', 'style', 'styles', 'mask', 'closable', 'getContainer']) {
      expect(source).not.toMatch(new RegExp(`${escape}\\s*[:=]\\s*\\{?\\s*(string|number|boolean|React)`))
    }
    // `placement` 不再扫字符串：它现在**由 `side` 一处推导**，扫描只会误伤这一行；真正的守卫是
    // `DrawerShape.test.ts` 里「`keyof DrawerProps` 不含 placement」的编译期判据。
    expect(source).toMatch(/placement=\{props\.side \?\? 'right'\}/)
    // 我们自己的样式里不许给抽屉整体定宽（`.drawer__sr-only` 的 1px 是读屏隐藏用的）。
    expect(css).not.toMatch(/\.drawer(?:__panel)?\s*(?:,|\{)[^}]*\bwidth\s*:/)
  })

  it('fills a parameterised title and keeps a missing placeholder visible', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const resolve = (value: string): string => (value === 'ui.test.counted' ? 'Gaps ({count})' : value)

    act(() => {
      root.render(
        <Drawer
          open
          mode="modal"
          size="narrow"
          titleKey="ui.test.counted"
          titleParams={{ count: '3' }}
          onClose={() => undefined}
          resolveText={resolve}>
          <p>body</p>
        </Drawer>
      )
    })
    expect(document.body.textContent).toContain('Gaps (3)')

    act(() => {
      root.render(
        <Drawer
          open
          mode="modal"
          size="narrow"
          titleKey="ui.test.counted"
          titleParams={{}}
          onClose={() => undefined}
          resolveText={resolve}>
          <p>body</p>
        </Drawer>
      )
    })
    // 缺参时占位符原样留着：读者看得见「这里少了一个数」，组件不替调用方猜。
    expect(document.body.textContent).toContain('Gaps ({count})')

    act(() => root.unmount())
    host.remove()
  })
})
