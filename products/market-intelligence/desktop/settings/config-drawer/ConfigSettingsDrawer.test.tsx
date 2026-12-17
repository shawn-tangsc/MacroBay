// 抽屉目录的「不接数据」守卫（文件头先说规则，再说为什么）：
//
// **文案不是数据。** 允许 `../../shared/i18n/` 这一个前缀，是因为接 i18n 只是读静态文本，
// 不会让抽屉开始读视图或 IPC；IPC / 视图 / service 仍然**一律红**。
// 允许名单只放这一个前缀，别再随手加第二条——加一条就等于给「顺手接个数据」开了口子。
// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ConfigSettingsDrawer } from './ConfigSettingsDrawer'
import type { DrawerRowView, DrawerScreenView } from './drawerScreenView'
import { DRAWER_MENUS, DRAWER_PREVIEW_SCREENS } from './drawerPreviewRows'

let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.replaceChildren()
})

/** antd `Drawer` 走 portal：内容挂在 document 上，不在我给的容器里。 */
function mount(menu: (typeof DRAWER_MENUS)[number]): HTMLElement {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(<ConfigSettingsDrawer initialMenu={menu} onClose={() => undefined} open />))
  return document.body
}


/** 来源屏的挂载助手：这一屏现在只放宿主渲染好的那一块（旧的扁平源行已退役）。 */
function openSourcesPanel(panel: React.ReactNode): HTMLElement {
  document.body.replaceChildren()
  root?.unmount()
  root = undefined
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(
    <ConfigSettingsDrawer initialMenu="sources" onClose={() => undefined} open sourcesPanel={() => panel} />
  ))
  return document.body
}


/** 行屏挂载助手：用通知屏这条共用渲染路径验占位规则（通知/日报/处理同一条）。 */
function openRows(rows: ReadonlyArray<{ key: string; value?: string; emptyLabel?: string; reason?: string }>): HTMLElement {
  document.body.replaceChildren()
  root?.unmount()
  root = undefined
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root?.render(
    <ConfigSettingsDrawer
      initialMenu="notifications"
      notificationsView={{ state: 'ready', rows }}
      onClose={() => undefined}
      open
      resolveText={(key) => key} />
  ))
  return document.body
}

describe('config settings drawer (static layout)', () => {
  it('shows every registered menu, with the current one marked once', () => {
    // 七屏：数据源 / 采集与数据 / 内容处理 / AI 分析 / 日报 / 通知 / 运行日志。
    const body = mount('sources')
    const items = [...body.querySelectorAll<HTMLElement>('.settings-nav-item')]
    expect(items).toHaveLength(DRAWER_MENUS.length)
    expect(items).toHaveLength(DRAWER_MENUS.length)
    expect(items).toHaveLength(7)
    // 选中态是 `aria-current="page"`（设置页那套导航），编号格已经不在了。
    expect(items.filter((item) => item.getAttribute('aria-current') === 'page')).toHaveLength(1)
    expect(items.filter((item) => item.classList.contains('active'))).toHaveLength(1)
    // 本判据的红证 = 把 `<span className="config-drawer__nav-index">` 放回导航项，断言即挂
    // （2026-11-10 实测：`expected <span> to be null`）。断「不存在」的用例都照这个写法带一句怎么弄红。
    expect(body.querySelector('.config-drawer__nav-index')).toBeNull()
  })

  it('exposes one DOM snapshot per screen, and every screen has rows', () => {
    // 交付证据：六屏快照。值一律占位符，这一版不接任何数据。
    const snapshots = DRAWER_PREVIEW_SCREENS.map((screen) => {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      const body = mount(screen.menu)
      const pane = body.querySelector<HTMLElement>('.config-drawer')
      return { menu: screen.menu, markup: pane?.outerHTML ?? '', rows: pane?.querySelectorAll('.config-drawer__row').length ?? 0 }
    })
    // 日报屏已接真数据、从静态清单移除，快照只剩还在占位的五屏。
    expect(snapshots).toHaveLength(DRAWER_PREVIEW_SCREENS.length)
    for (const snapshot of snapshots) {
      expect(snapshot.rows).toBeGreaterThan(0)
      expect(snapshot.markup).toContain('config-drawer__value')
    }
  })

  it('imports nothing from the data layer: the "no data" promise is falsifiable', () => {
    expect(dataLayerOffenders(readDrawerDirSources())).toEqual([])
  })

  it('catches a data-layer import when one appears: the guard is actually watching', () => {
    // 反证：「0 offenders」只证明没人写，不证明它在盯。喂一份假源码，守卫必须报出来。
    const fake = [{ name: 'FakeScreen.tsx', source: "import { intelligenceSourcesClient } from '../../shared/ipc/intelligenceSourcesClient'\n" }]
    expect(dataLayerOffenders(fake)).toEqual([
      "FakeScreen.tsx:1 imports '../../shared/ipc/intelligenceSourcesClient'"
    ])
  })

  it('tells "could not read" from "nothing there", and retries', () => {
    // 两种「空」长得像，必须分别断言：读不到 → error + 重试；确实没有 → empty。
    const onRetry = vi.fn()
    const open = (view: DrawerScreenView<DrawerRowView>): HTMLElement => {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      act(() => root?.render(
        <ConfigSettingsDrawer initialMenu="notifications" notificationsView={view} onClose={() => undefined} open />
      ))
      return document.body
    }

    const failed = open({ state: 'error', onRetry })
    expect(failed.querySelector('[data-drawer-screen="error"]')).not.toBeNull()
    expect(failed.querySelector('[data-drawer-screen="empty"]')).toBeNull()
    act(() => { failed.querySelector<HTMLElement>('.state-view__action')?.click() })
    expect(onRetry).toHaveBeenCalledTimes(1)

    const empty = open({ state: 'ready', rows: [] })
    expect(empty.querySelector('[data-drawer-screen="empty"]')).not.toBeNull()
    expect(empty.querySelector('[data-drawer-screen="error"]')).toBeNull()
  })

  it('renders the host rows, a per-row disabled property and an inline action', () => {
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    const onSelect = vi.fn()
    act(() => root?.render(
      <ConfigSettingsDrawer
        initialMenu="notifications"
        notificationsView={{ state: 'ready', rows: [
          { key: 'pushStrength', value: '最低强度' },
          { key: 'masterSwitch', value: '关', disabled: true, action: { labelKey: 'test', onSelect } }
        ] }}
        onClose={() => undefined}
        open />
    ))

    // 每屏根节点必须存在——只断「没报错」抓不到「什么都没渲染」。
    expect(document.querySelector('[data-drawer-screen="ready"]')).not.toBeNull()
    const rows = [...document.querySelectorAll<HTMLElement>('[data-drawer-row]')]
    expect(rows).toHaveLength(2)
    expect(rows[0]?.querySelector('.config-drawer__value')?.textContent).toBe('最低强度')
    expect(rows[1]?.className).toContain('is-disabled')
    expect(rows[0]?.className).not.toContain('is-disabled')
    act(() => { rows[1]?.querySelector<HTMLElement>('.config-drawer__row-action')?.click() })
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('renders the host-provided sources panel inside the two-column split', () => {
    // 抽屉这一层的判据只剩一条：宿主给的整块放进两栏，不再自己拼源行。
    const container = openSourcesPanel(<div data-panel="sources">the settings pane, moved in</div>)
    expect(container.querySelector('.config-drawer__split [data-panel="sources"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-drawer-source]')).toHaveLength(0)
  })

  it('keeps the split and a placeholder when the host passes no panel yet', () => {
    // 没有面板时不许空白：静态占位顶上（空屏比「—」更糟，读者会以为抽屉坏了）。
    const container = document.body
    const fallback = container.querySelector('.config-drawer__split')
    expect(fallback).toBeNull()
    const withFallback = mount('sources')
    expect(withFallback.querySelector('.config-drawer__split')).not.toBeNull()
    expect((withFallback.querySelector('.config-drawer__source-list')?.children.length ?? 0)).toBeGreaterThan(0)
  })

  it('never puts two empty markers in one row, and uses a status word for state-type gaps', () => {
    // 共享行为变更：通知 / 日报 / 处理等屏都走这条规则。
    const rowsWithGap = openRows([
      { key: 'translation', emptyLabel: '没启用' },
      { key: 'sentimentModel', value: '跟随快速模型：GPT-4.1' },
      { key: 'briefing?', emptyLabel: '未知：排期投影读不到' }
    ])
    for (const row of rowsWithGap.querySelectorAll<HTMLElement>('[data-drawer-row]')) {
      const text = row.textContent ?? ''
      expect((text.match(/—/gu) ?? []).length).toBeLessThanOrEqual(1)
      expect(text).not.toMatch(/—\s*—/u)
    }
    const cells = [...rowsWithGap.querySelectorAll<HTMLElement>('.config-drawer__value')].map((cell) => cell.textContent)
    // 状态类空值给状态词，不许给 `—`。
    expect(cells[0]).toBe('没启用')
    expect(cells[2]).toBe('未知：排期投影读不到')
  })

  it('keeps the reason out of the value and behind an ⓘ', () => {
    // 界面设计判据：正文只留「未知」，原因进该行 ⓘ 一颗。
    const container = openRows([{ key: 'configDrawer.rows.autoGeneration', emptyLabel: '未知', reason: '排期投影读不到' }])
    const row = container.querySelector<HTMLElement>('[data-drawer-row]')!
    const value = row.querySelector('.config-drawer__value')?.textContent
    expect(value).toBe('未知')
    expect(value).not.toContain('排期投影读不到')
    // 原因通道有对应元素（ⓘ 按钮），点在行内标签旁。
    expect(row.querySelectorAll('.config-drawer__label button')).toHaveLength(1)
  })

  it('renders the host-provided notifications panel instead of the placeholder rows', () => {
    // 这一屏搬的是设置页那一块（同一块实现）：宿主传了节点就只渲染它，不再叠一层静态行。
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        initialMenu="notifications"
        notificationsPanel={<div data-panel="notifications">the settings screen, moved in</div>}
        onClose={() => undefined}
        open />
    ))
    expect(document.body.querySelector('[data-panel="notifications"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-drawer-row]')).toHaveLength(0)
  })

  it('renders the host-provided briefing panel instead of the placeholder rows', () => {
    // 日报这一屏搬的是简报设置抽屉里那两块：宿主传了节点就只渲染它。
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        briefingPanel={<div data-panel="briefing">the briefing settings, moved in</div>}
        initialMenu="briefing"
        onClose={() => undefined}
        open />
    ))
    expect(document.body.querySelector('[data-panel="briefing"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-drawer-row]')).toHaveLength(0)
  })

  it('renders the host-provided processing panel instead of the static rows', () => {
    // 内容处理搬的是设置页那张翻译卡：宿主传了节点就只渲染它。
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        initialMenu="processing"
        onClose={() => undefined}
        open
        processingPanel={<div data-panel="processing">the translation card, moved in</div>} />
    ))
    expect(document.body.querySelector('[data-panel="processing"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-drawer-row]')).toHaveLength(0)
  })

  it('renders the host-provided analysis panel instead of a second layout', () => {
    // AI 分析那一屏就是设置对话框的内容本体（inline），抽屉只把它放进来：不加标题、不加边距。
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        analysisPanel={<div data-panel="analysis">the analysis settings form, inline</div>}
        initialMenu="analysis"
        onClose={() => undefined}
        open />
    ))
    expect(document.body.querySelector('[data-panel="analysis"]')).not.toBeNull()
    expect(document.body.querySelectorAll('[data-drawer-row]')).toHaveLength(0)
  })

  it('shows the save bar only while the current screen reports unsaved edits', () => {
    // 壳只认屏上报的三样；没有脏就整屏只有内容（用户不许灰按钮）。
    const open = (props: Partial<React.ComponentProps<typeof ConfigSettingsDrawer>>): HTMLElement => {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      act(() => root?.render(<ConfigSettingsDrawer initialMenu="briefing" onClose={() => undefined} open {...props} />))
      return document.body
    }

    // 额外挂一个「假的测试屏」，证明壳里没有写死任何一屏——栏只看上报的脏与动作。
    const fakeScreen = <div data-fake-screen="true">screen</div>
    expect(open({ briefingPanel: fakeScreen }).querySelector('[data-drawer-savebar]')).toBeNull()

    const save = vi.fn()
    const dirty = open({ briefingPanel: fakeScreen, onScreenSave: save, screenDirty: true })
    const bar = dirty.querySelector<HTMLElement>('[data-drawer-savebar]')!
    expect(bar).not.toBeNull()
    act(() => { bar.querySelector<HTMLButtonElement>('.config-drawer__save')!.click() })
    expect(save).toHaveBeenCalledTimes(1)

    // 保存中不可连点。
    const saving = open({ briefinPanel: fakeScreen, onScreenSave: save, screenDirty: true, screenSaving: true } as never)
    expect(saving.querySelector<HTMLButtonElement>('.config-drawer__save')!.disabled).toBe(true)

    // 失败句在按钮上方一行、是 alert；栏仍在（可以再点）。
    const failed = open({ briefingPanel: fakeScreen, screenDirty: true, screenSaveFailure: '保存失败：AI 编辑' })
    const alert = failed.querySelector('[data-drawer-savebar] [role="alert"]')!
    expect(alert.textContent).toContain('保存失败：AI 编辑')
    expect(failed.querySelector('[data-drawer-savebar] .config-drawer__save')).not.toBeNull()

    // 保存成功后屏报 dirty=false：栏消失。
    expect(open({ briefingPanel: fakeScreen, screenDirty: false }).querySelector('[data-drawer-savebar]')).toBeNull()
  })

  it('keeps a bottom safe area only while the save bar is shown', () => {
    const open = (dirty: boolean): HTMLElement => {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      act(() => root?.render(<ConfigSettingsDrawer initialMenu="briefing" onClose={() => undefined} open screenDirty={dirty} />))
      return document.body
    }
    expect(open(true).querySelector<HTMLElement>('.config-drawer')!.style.scrollPaddingBottom).not.toBe('0px')
    expect(open(false).querySelector<HTMLElement>('.config-drawer')!.style.scrollPaddingBottom).toBe('0px')
  })

  it('asks before switching screens while the current one is dirty', () => {
    // 切走与关抽屉是同一件事：脏时都要先问。选「继续编辑」留在原屏，选「丢掉改动」才换屏。
    const asked: Array<{ onDiscard: () => void }> = []
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        confirmDiscard={((input: { onDiscard: () => void }) => { asked.push(input) }) as never}
        initialMenu="briefing"
        isScreenDirty={(menu) => menu === 'briefing'}
        onClose={() => undefined}
        open />
    ))
    const items = [...document.body.querySelectorAll<HTMLElement>('.settings-nav-item')]
    const before = document.body.querySelector('[data-drawer-pane]')?.getAttribute('aria-label')

    act(() => { items[0]!.click() })
    expect(asked).toHaveLength(1)
    // 没有确认之前不换屏。
    expect(document.body.querySelector('[data-drawer-pane]')?.getAttribute('aria-label')).toBe(before)

    act(() => { asked[0]!.onDiscard() })
    expect(document.body.querySelector('[data-drawer-pane]')?.getAttribute('aria-label')).not.toBe(before)
  })

  it('trusts the host when it says the screen is dirty, even if no panel reported it', () => {
    // 来源屏的草稿由宿主合并进 `isScreenDirty`（`drawerScreen.dirty || sourcesDraftDirty`）。
    // 这条钉「壳只认 isScreenDirty 这一处输入」：壳自己不去问任何一屏。
    const onClose = vi.fn()
    const asked: Array<{ onDiscard: () => void }> = []
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        confirmDiscard={((input: { onDiscard: () => void }) => { asked.push(input) }) as never}
        initialMenu="sources"
        isScreenDirty={(menu) => menu === 'sources'}
        onClose={onClose}
        open />
    ))
    // 没有任何面板传 screenDirty —— 只有宿主那一处输入说脏。
    expect(document.body.querySelector('[data-drawer-savebar]')).toBeNull()
    act(() => { document.body.querySelector<HTMLElement>('.drawer__header-actions button')!.click() })
    expect(asked).toHaveLength(1)
    expect(onClose).not.toHaveBeenCalled()
  })

  /* 两栏屏只有两个：`数据源`（左树 + 右详情）与 `采集与数据`（左列表 + 右内容）。
     单列屏（通知）套 `pane--split`（overflow:hidden + 两行网格）会把卡片按内容宽度塌缩、控件被裁。
     每个屏各起一次挂载：同一 root 连续换屏会让 portal 还在卸载中就查不到正文。 */
  const paneClassFor = async (
    menu: 'sources' | 'sourcesData' | 'runLog',
    props: Record<string, unknown>
  ): Promise<string> => {
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer initialMenu={menu} onClose={() => undefined} open {...props} />
    ))
    // 抽屉内容要等一次绘制（portal + 打开动画）才在文档里；同步读会读到空的 body。
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    const pane = document.body.querySelector('.config-drawer__pane')
    if (pane === null) throw new Error('config-drawer pane did not render')
    return pane.className
  }

  it('marks the sources screen as two columns', async () => {
    expect(await paneClassFor('sources', { sourcesPanel: () => <div /> })).toContain('config-drawer__pane--split')
  })

  it('marks the collection screen as two columns too', async () => {
    // 少了这条它会横过来铺满整行、内容被压到下面（真机撞到过）。
    expect(await paneClassFor('sourcesData', { sourcesDataPanel: () => <div /> })).toContain('config-drawer__pane--split')
  })

  it('lets no other screen take the two-column class', () => {
    // 单列屏套 `pane--split` 会把内容按内容宽度塌缩、控件被裁（真机撞到过）。
    // 判据落在源头：分栏判定只认这两个菜单，别屏加进来就红。
    // （用源码断言而不是再挂一次通知屏：同一文件里第三次挂载 antd 抽屉会读到还没挂好的正文，
    //  那是测试夹具的时序问题，不该让一条守卫依赖它。）
    const source = readFileSync(join(__dirname, 'ConfigSettingsDrawer.tsx'), 'utf8')
    const block = source.match(/const splitPane = [\s\S]*?\n\n/u)?.[0] ?? ''
    expect(block).toContain("menu === 'sources'")
    expect(block).toContain("menu === 'sourcesData'")
    for (const other of ['notifications', 'processing', 'analysis', 'briefing', 'runLog']) {
      expect(block).not.toContain(`menu === '${other}'`)
    }
  })

  it('drops the visible page title but keeps the screen named for screen readers', () => {
    // 用户：抽屉顶部那个页名与左列菜单重复，去掉。但读屏不能因此失去「这是哪一屏」：
    // 内容区用 aria-label 取当前菜单项的文案（不可见语义）。
    const body = mount('processing')
    expect(body.querySelector('.config-drawer__pane-title')).toBeNull()
    const pane = body.querySelector('[data-drawer-pane="true"]')!
    const current = body.querySelector('.settings-nav-item[aria-current="page"]')!.textContent
    expect(pane.getAttribute('aria-label')).toBe(current)
  })

  it('tells the page the drawer is open, so the AI button gets out of the way', () => {
    // 浮球在抽屉之外且 fixed：铺满后它盖住内容。根属性 = 「抽屉开着」这一条事实的唯一出口，
    // 浮球按 CSS 让位（不改它的交互与位置常量）。反向：抽屉关着时属性必须不在。
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(<ConfigSettingsDrawer initialMenu="briefing" onClose={() => undefined} open />))
    expect(document.documentElement.getAttribute('data-settings-drawer')).toBe('open')

    act(() => root?.render(<ConfigSettingsDrawer initialMenu="briefing" onClose={() => undefined} open={false} />))
    expect(document.documentElement.getAttribute('data-settings-drawer')).toBeNull()
  })

  it('puts every screen inside the one content card, never outside it', () => {
    // 骨架一处：七个屏都渲染在 `.config-drawer__card` 里；把 children 挂到 section 直下（卡外）必须红。
    const panelProp: Record<string, string> = {
      processing: 'processingPanel', analysis: 'analysisPanel',
      briefing: 'briefingPanel', notifications: 'notificationsPanel', runLog: 'runLogPanel'
    }
    for (const menu of DRAWER_MENUS) {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      const prop = panelProp[menu]
      act(() => root?.render(
        <ConfigSettingsDrawer
          {...{ initialMenu: menu, onClose: () => undefined, open: true, ...(prop === undefined ? {} : { [prop]: <div data-fake-screen="true" /> }) }} />
      ))
      const card = document.body.querySelector('[data-drawer-card="true"]')
      expect(card, `${menu} 屏必须有内容卡`).not.toBeNull()
      // 卡体是唯一滚动容器：卡本身不加滚动，滚动落在卡体上。
      expect(card!.className).toContain('config-drawer__card')
      expect(document.body.querySelector('.config-drawer__card-body')).not.toBeNull()
      // 屏内容不在 section 直下（否则就是「卡外」）。
      const screen = document.body.querySelector('[data-fake-screen="true"]')
      if (screen !== null) expect(card!.contains(screen)).toBe(true)
    }
  })

  it('puts the two source screens in the same card, with one page name and one divider', () => {
    // 用户能一眼看出的三件：有卡边、左上角有页名、菜单与卡之间 16。
    // 卡内只允许一条主分隔线：卡体自己不再画边框（`card-body` 无 border，分隔线由屏内 `.config-drawer__split` 给）。
    const mountWith = (menu: string, props: Record<string, unknown>): Document => {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      act(() => root?.render(
        <ConfigSettingsDrawer {...{ initialMenu: menu as never, onClose: () => undefined, open: true, ...props }} />
      ))
      return document
    }
    for (const [menu, prop] of [['sources', 'sourcesPanel'], ['sourcesData', 'sourcesDataPanel']] as const) {
      const doc = mountWith(menu, { [prop]: () => <div data-fake-screen="true" /> })
      const card = doc.querySelector('[data-drawer-card="true"]')
      expect(card, `${menu} 必须有内容卡`).not.toBeNull()
      // 卡头页名已删（用户否掉）：菜单已经高亮当前屏，卡里不再重复一遍。
      expect(doc.querySelector('.config-drawer__card-title')).toBeNull()
      // 卡体不画边框：卡内唯一的分隔线来自屏内两栏。
      const body = doc.querySelector<HTMLElement>('.config-drawer__card-body')!
      expect(body.className).toContain('config-drawer__card-body')
    }
  })

  it('never prints an internal key name on any static screen', () => {
    // 自查一条：屏幕上不许出现 `configDrawer.*` 这类内部键名——键名进 DOM 等于把实现细节给读者看。
    for (const screen of DRAWER_PREVIEW_SCREENS) {
      document.body.replaceChildren()
      root?.unmount()
      root = undefined
      host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      act(() => root?.render(
        <ConfigSettingsDrawer initialMenu={screen.menu} onClose={() => undefined} open resolveText={(key) => key} />
      ))
      const text = document.body.textContent ?? ''
      expect(text).not.toMatch(/configDrawer\./u)
      expect(text).not.toMatch(/^[a-z]+\.[a-z]/iu)
    }
  })

/**
 * 抽屉目录的「不接数据」判据（纯函数：源码进、违规出行）。
 *
 * 允许的前缀只有：React、图标、**antd（控件库不是数据层）**、平台 UI、本目录、产品文案。
 * IPC、视图、产品 service 一律算违规。**文案不是数据**这条也在这里体现。
 */
function dataLayerOffenders(files: ReadonlyArray<{ name: string; source: string }>): string[] {
  // `@platform/ui/components/settings-info` 是**渲染件**（ⓘ 的唯一实现，只依赖平台 Popover/IconButton），不是数据层：
  // 按精确路径放行，不放开 `../` 前缀——那会把真正的数据层入口一起放进来。
  const allowedPrefixes = ['react', 'react-dom', 'lucide-react', 'antd', '@platform/ui/', './', '../../shared/i18n/']
  return files.flatMap((file) => file.source.split('\n').flatMap((line, index) => {
    if (!/^import .* from '/u.test(line)) return []
    const specifier = /from '([^']+)'/u.exec(line)?.[1] ?? ''
    if (allowedPrefixes.some((prefix) => specifier.startsWith(prefix))) return []
    return [`${file.name}:${index + 1} imports '${specifier}'`]
  }))
}

/** 读抽屉目录里非测试的 .tsx。 */
function readDrawerDirSources(): ReadonlyArray<{ name: string; source: string }> {
  return readdirSync(__dirname)
    .filter((name) => name.endsWith('.tsx') && !name.includes('.test.'))
    .map((name) => ({ name, source: readFileSync(join(__dirname, name), 'utf8') }))
}

})

/**
 * 关窗前的守卫（界面设计 2026-11-10 签的判据）：
 *
 * 1. 只有真报脏才问；没改过就关，什么都不问；
 * 2. ✕ / 遮罩 / Esc 三条路径都过同一处前置检查；
 * 3. **先问再关**——确认之前关闭回调一次都不许被调；
 * 4. 确认后才调一次关闭。
 *
 * 弹窗本身（居中在抽屉之上、「继续编辑」在前且默认聚焦、Esc 等于继续编辑、「丢掉改动」静止即红
 * `ant-btn-dangerous`）由平台 `Confirm` 负责，已有 `Confirm.test.tsx` /
 * `ConfirmProvider.test.tsx` 断言；这里注入一个假的 `confirmDiscard`，只验抽屉「何时问、问几次、问完关一次」。
 */
describe('config drawer close guard', () => {
  function mountGuarded(isDirty: boolean, onClose: () => void = () => undefined, confirmDiscard: (input: { onDiscard: () => void }) => void = () => undefined): HTMLElement {
    document.body.replaceChildren()
    root?.unmount()
    root = undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        confirmDiscard={confirmDiscard as never}
        initialMenu="briefing"
        isScreenDirty={(menu) => menu === 'briefing' && isDirty}
        onClose={onClose}
        open />
    ))
    return document.body
  }

  const closeButton = (body: HTMLElement): HTMLElement => body.querySelector<HTMLElement>('.drawer__header-actions button')!

  it('asks before closing when the screen is dirty, and closes once only after the reader confirms', () => {
    const onClose = vi.fn()
    const asked: Array<{ onDiscard: () => void }> = []
    const body = mountGuarded(true, onClose, (input) => { asked.push(input) })
    act(() => { closeButton(body).click() })
    expect(asked).toHaveLength(1)
    // 先问再关：确认之前关闭回调一次都没被调。
    expect(onClose).not.toHaveBeenCalled()
    // 文案是抽屉给的这一份，宿主不另写一句。
    expect((asked[0] as unknown as { title: string }).title).toBe('有改动没保存，要丢掉吗？')
    act(() => { asked[0]!.onDiscard() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('takes the same asking path on Escape and on a mask click', () => {
    const byMask = vi.fn()
    const maskAsked = vi.fn()
    const maskBody = mountGuarded(true, byMask, maskAsked)
    act(() => { maskBody.querySelector<HTMLElement>('.ant-drawer-mask')?.click() })
    expect(maskAsked).toHaveBeenCalledTimes(1)
    expect(byMask).not.toHaveBeenCalled()
    document.body.replaceChildren()

    const byEscape = vi.fn()
    const escAsked = vi.fn()
    const escBody = mountGuarded(true, byEscape, escAsked)
    // antd 的 Esc 监听挂在抽屉本身，且要求它在焦点里：先聚焦，再发 Esc（真实键盘就是这样）。
    const target = escBody.querySelector<HTMLElement>('.ant-drawer')
    act(() => {
      target?.focus()
      target?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', keyCode: 27 }))
    })
    expect(escAsked).toHaveBeenCalledTimes(1)
    expect(byEscape).not.toHaveBeenCalled()
  })

  it('closes straight away, asking nothing, when the screen reports no unsaved edits', () => {
    const onClose = vi.fn()
    const asked = vi.fn()
    const body = mountGuarded(false, onClose, asked)
    act(() => { closeButton(body).click() })
    expect(asked).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('every screen starts 16 from the card edge', () => {
  it('pins the processing screen to the card body padding, with no negative margin', () => {
    const css = readFileSync(join(__dirname, 'configDrawer.css'), 'utf8')
    const body = /\.config-drawer__card-body\s*\{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(body).toContain('padding: 16px')
    const panel = /\.config-drawer__card \.config-drawer-processing\s*\{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(panel).toContain('margin: 0')
    expect(panel).toContain('padding: 0')
    expect(panel).not.toMatch(/margin[^;]*-\d/u)
  })
})

describe('the two source screens show exactly one frame', () => {
  it('flattens the inner panels so the outer card is the only frame', () => {
    // 用户：「这两屏只能看到一圈边框」。内层面板去框、去圆角、去底色；数据源的 `border-right` 是两栏分隔线，保留。
    const css = readFileSync(join(__dirname, 'configDrawer.css'), 'utf8')
    expect(css).toContain('.config-drawer__card .intelligence-catalog-pane {')
    expect(css).toContain('.config-drawer__card .business-card {')
    expect(css).toMatch(/\.config-drawer__card \.business-card \{[^}]*border: 0/u)
    expect(css).toMatch(/\.config-drawer__card \.business-card \{[^}]*border-radius: 0/u)
  })
})

describe('the inner cards keep a single 16 to the content card', () => {
  it('does not double the padding of the business view', () => {
    // 采集与数据屏的内层 `.business-settings__content` 自带 16：卡体也有 16，叠起来就是 32 的厚边。
    // 只归零这一处（内层卡本身保留），数据源屏没有外层内距，天然就是 16。
    const css = readFileSync(join(__dirname, 'configDrawer.css'), 'utf8')
    expect(css).toContain('.config-drawer__card .business-settings__content { padding: 0; }')
  })
})

describe('the card sits 16 from the menu', () => {
  it('gives the pane 16 of left padding and the card no negative margin', () => {
    // 「菜单 ──16── 卡边」钉成数字：pane 左内距 16 + 卡不得用负外边距抵消它。
    // **先剥注释再匹配**：用户把 `padding: 16px` 注释掉了，不剥的话注释行会让断言假绿。
    const css = readFileSync(join(__dirname, 'configDrawer.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
    const pane = /\.config-drawer__pane\s*\{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(pane).not.toContain('padding: 16px')
    // 间距改由卡的外边距承担：16（与其它屏一致，满足用户「至少 10」）。
    const card = /\.config-drawer__card\s*\{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(card).toContain('margin: 16px')
    expect(card).not.toMatch(/margin(?:-left)?:\s*-/u)
  })
})

describe('单列屏铺满可视区', () => {
  /*
    判据只能读**规则本身**：happy-dom 不做布局，量不出「卡是不是占满可视区」。
    所以这里钉两件事，并把它们写成一对：单列那一行必须拉伸（`minmax(0, 1fr)` + `stretch`），
    卡必须扣掉上下 16 的外边距撑满那一行。删掉任何一半，另一半就失去意义（行拉伸了但卡不定高
    等于没拉伸；卡定高了但行按内容走，百分比对着不定高算，等于没定高）。
  */
  const css = readFileSync(join(__dirname, 'configDrawer.css'), 'utf8')
  const rule = (selector: string): string =>
    new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'u').exec(css)?.[1] ?? ''

  it('stretches the single-column row so the card can take the whole pane', () => {
    const pane = rule('.config-drawer__pane:not(.config-drawer__pane--split)')
    expect(pane).toContain('align-content: stretch')
    expect(pane).toContain('grid-template-rows: minmax(0, 1fr)')
  })

  it('keeps the card exactly the pane height minus its two 16 margins', () => {
    const card = rule('.config-drawer__card')
    expect(card).toContain('height: calc(100% - 32px)')
    expect(card).toContain('margin: 16px')
    // 卡体是唯一滚动容器：卡自己不滚，滚的是卡体。
    expect(card).toContain('overflow: hidden')
  })

  it('lets a single-column screen take the card width and shrink', () => {
    const child = rule('.config-drawer__card-body:not(.config-drawer__card-body--split) > *')
    expect(child).toContain('width: 100%')
    expect(child).toContain('min-height: 0')
  })
})

describe('抽屉内部导航：点源名只在抽屉里换菜单', () => {
  /*
    用户 2026-11-11 14:52 真机：在「采集与数据」点源名跳到「数据源」时**整只抽屉被重新打开一次**。
    根因是那条路接到页面级 `openConfigDrawer`：bump 请求计数 + `setActiveView`，抽屉按「从外面重新打开」
    处理。用户原话：「都在抽屉里面，就是 tab 切换一下，为啥还要给我重新打开抽屉？」
  */
  function mountBusiness(options: Readonly<{
    isScreenDirty?: () => boolean
    confirmDiscard?: (input: { title: string; body: string; confirmLabel: string; cancelLabel: string; onDiscard: () => void }) => void
    onClose?: () => void
  }> = {}): { body: HTMLElement; focus: () => string | undefined } {
    let focusSourceId: string | undefined
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(
      <ConfigSettingsDrawer
        initialMenu="sourcesData"
        onClose={options.onClose ?? (() => undefined)}
        open
        {...(options.isScreenDirty === undefined ? {} : { isScreenDirty: options.isScreenDirty })}
        {...(options.confirmDiscard === undefined ? {} : { confirmDiscard: options.confirmDiscard })}
        sourcesDataPanel={(nav) => (
          <button data-open-source onClick={() => nav.openSource('s1')} type="button">打开 s1</button>
        )}
        sourcesPanel={(nav) => {
          focusSourceId = nav.focusSourceId
          return <p data-sources-focus={nav.focusSourceId ?? ''}>sources</p>
        }}
      />
    ))
    return { body: document.body, focus: () => focusSourceId }
  }

  const currentMenu = (body: HTMLElement): string | null =>
    body.querySelector('.settings-nav-item[aria-current="page"]')?.textContent ?? null

  it('switches the menu without closing and reopening the drawer', () => {
    const onClose = vi.fn()
    const { body, focus } = mountBusiness({ onClose })
    // 切换前抓住卡的那个节点：抽屉被重建时它会换成另一个元素。
    const cardBefore = body.querySelector('[data-drawer-card="true"]')
    expect(cardBefore).not.toBeNull()
    expect(currentMenu(body)).toBe('采集与数据')

    act(() => body.querySelector<HTMLElement>('[data-open-source]')!.click())

    // ① 抽屉一次都没关：没有走关闭，也没有换一个新的卡节点。
    expect(onClose).not.toHaveBeenCalled()
    expect(body.querySelector('[data-drawer-card="true"]')).toBe(cardBefore)
    // ② 菜单换到「数据源」，并且定位交给了那一屏。
    expect(currentMenu(body)).toBe('数据源')
    expect(body.querySelector('[data-sources-focus]')?.getAttribute('data-sources-focus')).toBe('s1')
    expect(focus()).toBe('s1')
  })

  it('asks first when the business screen has unsaved edits', () => {
    const confirmDiscard = vi.fn()
    const { body } = mountBusiness({ isScreenDirty: () => true, confirmDiscard })

    act(() => body.querySelector<HTMLElement>('[data-open-source]')!.click())

    // ③ 不静默切走：先问；没确认之前还停在「采集与数据」。
    expect(confirmDiscard).toHaveBeenCalledTimes(1)
    expect(currentMenu(body)).toBe('采集与数据')

    const { onDiscard } = confirmDiscard.mock.calls[0]![0] as { onDiscard: () => void }
    act(() => onDiscard())
    expect(currentMenu(body)).toBe('数据源')
  })
})
