// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { CryptoIntelligenceDashboard } from './CryptoIntelligenceDashboard'
import { ANALYSIS_DRAWER_DRAG, ANALYSIS_DRAWER_SIZE } from './analysisDrawerDrag'
import { MARKET_ANALYSIS_COMPACT_MAX_WIDTH, MARKET_ANALYSIS_DRAWER, MarketAnalysisDashboardLayout } from './MarketAnalysisDashboardLayout'

/**
 * pad 竖屏：看板是底盘，会话入口常驻右下（用户 2026-11-24 拍板，原型
 * `docs-private/05-desktop/ui-audit/prototypes/2026-11-24-pad-agent-drawer.html`）。
 *
 * 这一组钉的是**入口在哪儿、会不会被藏起来**——不是样式细节：
 * ① 那排「市场看板 / 数字货币解读」切换已经撤掉，没有东西能把看板换走；
 * ② 会话圆钮挂在布局根上，不在 agent 栏里（窄档那栏是隐藏的，挂进去就等于没有入口）。
 */
const portal = productText['zh-CN'].pages.intelligence.portal
const asOf = '2026-10-07T09:06:14.792Z'
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const never = async () => ({ state: 'unavailable' })
const dashboardProps = {
  text: portal.dashboard,
  client: { queryMonth: never } as never,
  fundingRateClient: { query: never } as never,
  now: () => new Date(asOf),
  onBack: () => {},
  onConfigureSources: () => {},
  onManageSource: () => {},
  onOpenCalendar: () => {}
}

const detailSummary = {
  id: 'mi-as-1', schemaVersion: 1, analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
  eventAssessment: '宏观数据已发布，资本流向与价格反应需要结合后续证据判断。', knownFacts: [],
  transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: [], createdAt: asOf
}

function stubPlatform(newsItems: readonly unknown[] = [], timelineItems: readonly unknown[] = [], detailReadable = false): void {
  const invoke = vi.fn(async (_product: string, method: string) => {
    if (method === 'marketAnalysis.getSummary') return detailReadable ? detailSummary : []
    if (detailReadable && method === 'marketAnalysis.getAnalysisRun') return {
      id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', failureCode: null,
      queuedAt: asOf, startedAt: asOf, completedAt: asOf, asOf, dataCutoff: asOf, evidenceCount: 1, change: null
    }
    if (method === 'marketAnalysis.getSettings') return { enabled: detailReadable, providerId: detailReadable ? 'provider-1' : '', modelId: detailReadable ? 'model-1' : '', updatedAt: asOf }
    if (method === 'marketAnalysis.listTimeline') return { schemaVersion: 1, nextCursor: null, items: timelineItems }
    if (method === 'marketAnalysis.getLatestAttempt') return null
    if (method === 'intelligence.getNewsSentiment') {
      return { state: newsItems.length > 0 ? 'available' : 'empty', asOf, generatedAt: asOf, window: '24h', items: newsItems, caveats: [] }
    }
    return []
  })
  vi.stubGlobal('platform', {
    products: { invoke },
    settings: { get: async () => ({ modelDefaults: {} }) },
    agents: { getState: async () => ({ agents: [], sessions: [], messagesBySessionId: {} }), onStateChanged: () => () => {} }
  })
}

async function mount(timelineItems: readonly unknown[] = [], detailReadable = false): Promise<HTMLElement> {
  stubPlatform([], timelineItems, detailReadable)
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(MarketAnalysisDashboardLayout, {
      text: portal,
      children: createElement(CryptoIntelligenceDashboard, { ...dashboardProps } as never)
    }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  return container
}

/**
 * 窄档：布局根量出来的宽度就是 pad 竖屏那一档。
 *
 * 判窄靠 `ResizeObserver` 量布局根（与 CSS 容器查询同一个量），happy-dom 不带它，
 * 所以给一个「观察时立刻回调」的替身，宽度由用例给。
 */
function stubWidth(width: number): void {
  vi.stubGlobal('ResizeObserver', class {
    private readonly callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) { this.callback = callback }
    observe(): void {
      this.callback([{ contentRect: { width } }] as unknown as ResizeObserverEntry[], this as unknown as ResizeObserver)
    }
    unobserve(): void {}
    disconnect(): void {}
  })
}

async function mountNarrow(width = 908, timelineItems: readonly unknown[] = [], detailReadable = false): Promise<HTMLElement> {
  stubWidth(width)
  return mount(timelineItems, detailReadable)
}

describe('宽档右栏（用户 2026-12-01）', () => {
  it('右栏顶部是 AI 时间轴，不再是「最新 AI 结论」单卡', async () => {
    stubWidth(1680)
    const container = await mount([{
      id: 'mi-tl-wide', eventGroupId: 'mi-eg-wide', analysisRunId: 'mi-ar-wide', kind: 'analysis',
      status: 'published', occurredAt: asOf, summaryRef: 'mi-as-wide', safeTitle: '市场分析已生成',
      safeExcerpt: '结论正文。', version: 1
    }])
    const rail = container.querySelector('.mi-analysis-agent-workspace')
    expect(rail, '宽档右栏没渲染').not.toBeNull()
    // 栏头挂点里就是时间轴。
    const slot = rail!.querySelector('[data-dashboard-policy-slot]')
    expect(slot, '右栏顶部挂点不见了').not.toBeNull()
    expect(slot!.querySelector('.mi-analysis-drawer__timeline')).not.toBeNull()
    // 单条结论卡不在宽档常驻。
    expect(rail!.querySelector('.mi-analysis-conclusion-card')).toBeNull()
    // 三颗动作在块自己头上（宽档没有抽屉标题行可挂）：立即分析 / 失败明细 / 设置。
    const actions = [...slot!.querySelectorAll('.mi-analysis-drawer__section-head button')]
    expect(actions.map((button) => button.textContent?.trim() || button.getAttribute('aria-label')))
      .toEqual(['立即分析', '失败明细', '设置'])
    // 重点舆情仍在下面。
    expect(rail!.querySelector('.mi-news-sentiment')).not.toBeNull()
  })

  // 用户 2026-12-01 真机「这里的不能滚动」：结构对、滚动链断在**两步 portal 的中间层**上。
  // 看板先把结论挂点送进栏头、布局再把时间轴送进挂点，挂点没有尺寸语义 → 时间轴拿 auto 高度、
  // 3 千多像素的内容把栏撑开，栏头 `overflow: hidden` 一裁，滚动条永远不出现。
  it('栏头到时间轴中间只有看板挂点这一层，且样式把高度一路让下去', async () => {
    stubWidth(1680)
    const container = await mount([{
      id: 'mi-tl-chain', eventGroupId: 'mi-eg-chain', analysisRunId: 'mi-ar-chain', kind: 'analysis',
      status: 'published', occurredAt: asOf, summaryRef: 'mi-as-chain', safeTitle: '市场分析已生成',
      safeExcerpt: '结论正文。', version: 1
    }])
    const slot = container.querySelector('[data-dashboard-policy-slot]')
    expect(slot, '右栏顶部挂点不见了').not.toBeNull()
    const timeline = slot!.querySelector('.mi-analysis-drawer__timeline')
    expect(timeline, '栏头里没有时间轴').not.toBeNull()
    // 链只有一条：栏头 > 看板挂点（中间层）> 时间轴。多包一层，栏头那条 flex 链就断在它那里。
    expect(timeline!.parentElement?.hasAttribute('data-dashboard-conclusion-slot')).toBe(true)
    expect(timeline!.parentElement?.parentElement).toBe(slot)
    // 中间层在样式里必须把高度让下去。这条是棘轮：行为证据是探针量到的「能滚到底」，见提交说明。
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
    const rule = css.match(/\.mi-analysis-agent-workspace > \[data-dashboard-policy-slot\] > \[data-dashboard-conclusion-slot\] \{([^}]*)\}/)
    expect(rule, '栏头到看板挂点的高度链规则不见了').not.toBeNull()
    expect(rule![1]).toMatch(/display:\s*flex/)
    expect(rule![1]).toMatch(/flex-direction:\s*column/)
    expect(rule![1]).toMatch(/min-height:\s*0/)
    expect(rule![1]).toMatch(/flex:\s*1 1 0/)
  })
})

describe('pad 竖屏的会话入口', () => {
  it('没有「市场看板 / 数字货币解读」切换行，看板换不走', async () => {
    const container = await mount()
    expect(container.querySelector('.mi-analysis-dashboard-layout__switch')).toBeNull()
    // 撤干净了：样式表里也不该再留着这一行（留着就会被下一个人当回退路径加回来）。
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
    expect(css).not.toContain('.mi-analysis-dashboard-layout__switch')
    const narrow = css.slice(css.indexOf('@container mi-analysis-dashboard (max-width: 1303px)'))
    expect(narrow).toContain('.mi-analysis-agent-workspace { display: none; }')
  })

  it('会话圆钮挂在布局根上，不在窄档会被隐藏的 agent 栏里', async () => {
    const container = await mount()
    const button = container.querySelector('[data-agent-floating-button]')
    expect(button).not.toBeNull()
    const host = container.querySelector('[data-agent-control-host]')
    expect(host).not.toBeNull()
    expect(host!.contains(button!)).toBe(true)
    // 窄档那一栏整体隐藏（只是隐藏、不卸载）；圆钮挂在里面就永远看不见。
    expect(container.querySelector('.mi-analysis-agent-workspace')?.contains(button!)).toBe(false)
    expect(button!.getAttribute('aria-expanded')).toBe('false')
  })
})
it('量窄档用的数字，与样式表那条容器查询同值', async () => {
  // 两个来源会漂：CSS 改了数、JS 还按老数切，抽屉就出现在「两栏其实已经并排」的宽度上。
  const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
  const cssMax = Number(/@container mi-analysis-dashboard \(max-width: (\d+)px\)/.exec(css)?.[1])
  expect(cssMax).toBeGreaterThan(0)
  expect(MARKET_ANALYSIS_COMPACT_MAX_WIDTH).toBe(cssMax)
})

/**
 * 窄档的入口是**底部居中胶囊**（用户 2026-11-24 定：圆形悬浮钮在窄档撤掉）。
 *
 * 24 的 `IconButton` 外套 8px 内距 → 外径约 40，距底 12、水平居中、带阴影。
 * 只换形态不换语意：可访问名仍是「打开分析对话」。宽档那颗可拖圆钮与浮窗面板一行不改。
 */
it('窄档底部是一颗居中胶囊，不是右下圆形钮', async () => {
  const container = await mountNarrow()
  const capsule = container.querySelector<HTMLElement>('.mi-agent-capsule')!
  expect(capsule).not.toBeNull()
  const button = capsule.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!
  expect(button.getAttribute('aria-label')).toBe(portal.analysisWorkspace.openChat)
  // 小胶囊里没有圆形悬浮钮（那是宽档的形态）。
  expect(container.querySelector('.mi-agent-floating__button[data-compact]')).toBeNull()
  const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
  const rule = css.slice(css.indexOf('.mi-agent-capsule {'), css.indexOf('\n}', css.indexOf('.mi-agent-capsule {')) + 2)
  expect(rule).toContain('bottom: 12px')
  expect(rule).toContain('left: 50%')
  expect(rule).toContain('padding: 8px')
  expect(rule).toContain('border-radius: 999px')
  // 与两个面一样压在 antd 1000 之下（由一屏的层根算出），否则设置抽屉会被它盖住。
  expect(rule).toContain('z-index: calc(var(--mi-layer-base, 994) - 4)')
  // 底部留白是**滚动内容末尾的透明占位**，不是容器 padding：padding 会跟着滚动容器的背景
  // 一起画，和卡片画布色不同时就是一条横贯色带（用户 2026-11-24 的截图）。
  // 占位挂在**看板自己的滚动区**上：挂在布局层会把那层顶出溢出，多出第二条滚动条
  // （用户 2026-11-25 的截图），滚到底时留白也不在内容里。
  expect(css).not.toContain('.mi-analysis-dashboard-layout__dashboard { padding-bottom: 56px; }')
  const spacer = css.slice(
    css.indexOf('.mi-analysis-dashboard-layout[data-compact] .mi-crypto-dashboard__scroll::after'),
    css.indexOf('\n}', css.indexOf('.mi-analysis-dashboard-layout[data-compact] .mi-crypto-dashboard__scroll::after')) + 2
  )
  expect(spacer).toContain('height: 56px')
  // 占位**没有背景**：有背景就是第二条色带。
  expect(spacer).not.toContain('background')
})

it('首帧就落窄档：没有 ResizeObserver 也不按宽档画一帧', async () => {
  // 只给同步量（`getBoundingClientRect`），不留 ResizeObserver：等它回调就已经按宽档画过一帧。
  vi.stubGlobal('ResizeObserver', undefined)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 908, height: 1440, top: 0, left: 0, right: 908, bottom: 1440, x: 0, y: 0, toJSON: () => ({})
  } as DOMRect)
  const container = await mount()
  expect(container.querySelector('.mi-agent-capsule')).not.toBeNull()
})

/**
 * 抽屉开着时看板那一层不可聚焦（界面设计 2026-11-24 复签第 1 条）。
 *
 * 机制是 `inert`，不是遮罩的指针遮挡：遮罩管的是指针与视觉，键盘 Tab 是另一件事。
 * 两条判据：① 开着时整层 inert（行为上：里面的元素 focus 拿不到焦点）；② 关掉后撤掉、焦点回得去。
 */
describe('抽屉开着时看板那一层不可聚焦', () => {
  const openSheet = async (container: HTMLElement) => {
    await act(async () => container.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
  }

  it('开着时看板整层 inert，焦点进不去；抽屉自己还能操作', async () => {
    const container = await mountNarrow()
    const panes = container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout__panes')!
    expect(panes.hasAttribute('inert')).toBe(false)
    await openSheet(container)
    expect(panes.hasAttribute('inert')).toBe(true)
    // 行为判据：这一层里的可聚焦元素拿不到焦点（`inert` 一管就够，不靠遮罩挡住指针）。
    const probe = document.createElement('button')
    panes.append(probe)
    probe.focus()
    expect(document.activeElement).not.toBe(probe)
    // 抽屉不在这一层里：它自己仍可操作，打开时焦点落在它的关闭上。
    const sheet = container.querySelector<HTMLElement>('[data-agent-sheet]')!
    expect(sheet.getAttribute('data-open')).toBe('true')
    expect(panes.contains(sheet)).toBe(false)
    expect(document.activeElement).toBe(sheet.querySelector('.icon-button'))
  })

  it('关掉之后 inert 撤掉，焦点能回到看板', async () => {
    const container = await mountNarrow()
    const panes = container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout__panes')!
    const probe = document.createElement('button')
    panes.append(probe)
    await openSheet(container)
    expect(panes.hasAttribute('inert')).toBe(true)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(panes.hasAttribute('inert')).toBe(false)
    probe.focus()
    expect(document.activeElement).toBe(probe)
  })
})

/**
 * v3 的两个面（用户 2026-11-24 拍板，`2026-11-24-pad-edge-handle-v3.md`）：
 * 左抽屉＝最新 AI 结论 + 重点舆情；底部聊天框＝对话 + 输入 + 一条「选中事件」。互斥。
 *
 * 两档：容器 ≥900 并排（抽屉**覆盖**右半 454、看板不重排、不遮罩）；<900 整幅遮盖（等于切视图）。
 * 靠哪一边由 `MARKET_ANALYSIS_DRAWER.edge` 一处决定，样式按 `data-edge` 挂两套。
 */
describe('pad 竖屏 v3：左抽屉 + 底部聊天框', () => {
  const drawer = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer]')!
  const grip = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!
  const panes = (container: HTMLElement) => container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout__panes')!
  const scrim = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer-scrim]')!
  const readCss = () => readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')

  it('960 档：抽屉**覆盖**在右缘，看板不重排（用户 2026-11-24 真机纠正）', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    expect(drawer(container).getAttribute('data-tier')).toBe('side')
    // 并排档也有遮罩（用户 2026-11-27：所有侧边抽屉外面都要有遮罩）：看板 inert，点不进去、Tab 也进不去。
    expect(container.querySelector('[data-analysis-drawer-scrim]')).not.toBeNull()
    expect(panes(container).hasAttribute('inert')).toBe(true)
    // 但**不写 `aria-modal`**：左侧图标栏没 inert、还点得动，写它就等于承诺「外面全不可达」。
    // 并排档的边界由 `inert` 划——被遮罩盖住的那一层不可达（界面设计 2026-11-27）。
    expect(drawer(container).hasAttribute('aria-modal')).toBe(false)
    const css = readCss()
    // 至少半屏（固定 340 太窄）；窄于 420 就全宽。仍是覆盖，不是挤压。
    expect(css).toContain('--mi-analysis-drawer-width: 420px')
    expect(css).toContain(".mi-agent-drawer[data-tier='side'] { width: max(50%, var(--mi-analysis-drawer-width)); }")
    // **覆盖不是让位**：两条 margin 让位规则已经删掉，看板保持原宽度。
    expect(css).not.toContain('margin-left: var(--mi-analysis-drawer-width)')
    expect(css).not.toContain('margin-right: var(--mi-analysis-drawer-width)')
    expect(css).toContain(".mi-agent-drawer[data-edge='right'] { right: 0; left: auto;")
  })

  it('800 档：整幅遮盖（等于切视图），看板 inert、圆钮不渲染', async () => {
    const container = await mountNarrow(748)
    expect(drawer(container).getAttribute('data-tier')).toBe('full')
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    // 整幅档是模态：有遮罩、看板不可聚焦、圆钮撤掉（它 z 比遮罩高，压上去就是第二层入口）。
    expect(container.querySelector('[data-analysis-drawer-scrim]')).not.toBeNull()
    expect(panes(container).hasAttribute('inert')).toBe(true)
    // 整幅档盖住整幅、图标栏也 inert：这一档才报 `aria-modal`。
    expect(drawer(container).getAttribute('aria-modal')).toBe('true')
    expect(container.querySelector('[data-agent-floating-button]')).toBeNull()
    expect(readCss()).toContain(".mi-agent-drawer[data-tier='full'] { width: 100%; box-shadow: none; }")
  })

  it('并排档抽屉开着时胶囊仍显示（两者不重叠）；整幅档才不渲染', async () => {
    // 胶囊在底部居中，跟右半的抽屉不重叠（960 档离抽屉左沿还有 6px）：点它 = 问一句。
    const side = await mountNarrow(908)
    await act(async () => grip(side).click())
    expect(drawer(side).getAttribute('data-open')).toBe('true')
    expect(side.querySelector('[data-agent-floating-button]')).not.toBeNull()
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    // 整幅档：抽屉盖住整幅、是模态，胶囊不渲染。
    const full = await mountNarrow(748)
    await act(async () => grip(full).click())
    expect(full.querySelector('[data-agent-floating-button]')).toBeNull()
  })

  it('打开抽屉时焦点落到关闭键，把手开着时 inert', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    const close = drawer(container).querySelector<HTMLButtonElement>('.mi-agent-drawer__head > .icon-button:last-of-type')
    expect(document.activeElement).toBe(close)
    // 开着时把手 inert：焦点已经在关闭键上，别再 Tab 回一个被盖住的入口。
    expect(grip(container).hasAttribute('inert')).toBe(true)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(grip(container).hasAttribute('inert')).toBe(false)
    expect(document.activeElement).toBe(grip(container))
  })

  it('胶囊命中区是整块 40×40（24 的钮 + 8px ::after），不是只有中间 24', async () => {
    const css = readCss()
    const rule = css.slice(
      css.indexOf('.mi-agent-capsule .icon-button::after'),
      css.indexOf('\n}', css.indexOf('.mi-agent-capsule .icon-button::after')) + 2
    )
    expect(rule).toContain('inset: -8px')
    // 24 + 8 × 2 = 40：与起拖条排除的矩形同一个数——**只在常量里写一份**，两边不许各写各的。
    expect(ANALYSIS_DRAWER_DRAG.capsuleHitSize).toBe(24 + 8 * 2)
    expect(ANALYSIS_DRAWER_DRAG.capsuleInset).toBe(12)
    const capsuleRule = css.slice(css.indexOf('.mi-agent-capsule {'), css.indexOf('\n}', css.indexOf('.mi-agent-capsule {')) + 2)
    expect(capsuleRule).toContain(`bottom: ${ANALYSIS_DRAWER_DRAG.capsuleInset}px`)
  })

  it('整幅档开着时左侧图标栏也 inert（并排档不关，导航要能用）', async () => {
    const rail = document.createElement('aside')
    rail.className = 'global-sidebar'
    document.body.append(rail)
    // 并排档：看板要能读、导航也要能用。
    const side = await mountNarrow(908)
    await act(async () => grip(side).click())
    expect(rail.hasAttribute('inert')).toBe(false)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    document.body.append(rail)
    // 整幅档＝切到这一屏：图标栏不在布局根里、也盖不到，只能从外面关掉。
    const full = await mountNarrow(748)
    await act(async () => grip(full).click())
    expect(rail.hasAttribute('inert')).toBe(true)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(rail.hasAttribute('inert')).toBe(false)
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    document.body.append(rail)
    // 聊天框也是模态（`aria-modal`）：Tab 同样不许走到左侧图标栏。
    const chat = await mountNarrow(908)
    await act(async () => chat.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
    expect(rail.hasAttribute('inert')).toBe(true)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(rail.hasAttribute('inert')).toBe(false)
  })

  it('两个面互斥：开一个关另一个（不卸载，草稿与滚动位置都留着）', async () => {
    const container = await mountNarrow(908)
    // 抽屉先开：焦点落在关闭键，把手 inert。
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    // 点胶囊 = 问一句：聊天框开，抽屉自己关掉。
    await act(async () => container.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
    expect(container.querySelector('[data-agent-sheet]')?.getAttribute('data-open')).toBe('true')
    expect(drawer(container).getAttribute('data-open')).toBe('false')
    // 关掉只是不可见：两个面都还在树上，没被卸载（草稿、舆情滚动位置都留着）。
    expect(drawer(container)).not.toBeNull()
    expect(container.querySelector('[data-agent-sheet]')).not.toBeNull()
  })

  it('聊天框开着时把手不渲染（它露在聊天框上沿之上），关掉就回来', async () => {
    const container = await mountNarrow(908)
    await act(async () => container.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
    // 把手 z（层根 − 1）高于聊天框遮罩（层根 − 2）、又竖直居中：聊天框没铺满时会在上沿露半截。
    // 比降 z 干净的做法：聊天框开着时整块不渲染。
    expect(container.querySelector('.mi-agent-drawer__grip')).toBeNull()
    // 聊天框关掉：把手回来，且不 inert（抽屉关着，键盘 Tab 得能到它）。
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(container.querySelector('.mi-agent-drawer__grip')).not.toBeNull()
    expect(grip(container).hasAttribute('inert')).toBe(false)
    // 回来之后仍能从它开抽屉，焦点照旧落到关闭键上。
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    expect(document.activeElement).toBe(drawer(container).querySelector('.mi-agent-drawer__head > .icon-button:last-of-type'))
  })

  it('完整列表仍能从标题行那一颗按钮打开，且没有第二个入口', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    // 内嵌时间轴自己不再有段头行：那一行整行不存在（用户 2026-12-01「这个单独一行完整列表不要呀」）。
    expect(container.querySelector('.mi-analysis-drawer__section-head')).toBeNull()
    // 标题行三颗（用户 2026-12-01）：立即分析、失败明细、设置——各一颗，没有重复入口。
    const headButtons = [...container.querySelectorAll('.mi-agent-drawer__head-actions button')]
    expect(headButtons.map((button) => button.textContent?.trim() || button.getAttribute('aria-label'))).toEqual(['立即分析', '失败明细', '设置'])
    await act(async () => (headButtons[1] as HTMLButtonElement).click())
    for (let tick = 0; tick < 12 && document.body.querySelector('.mi-analysis-timeline-drawer') === null; tick += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    }
    // 完整列表抽屉（成功/失败两页签）确实开出来了。
    const fullList = document.body.querySelector('.mi-analysis-timeline-drawer')
    expect(fullList).not.toBeNull()
  })

  it('抽屉里是「AI 时间轴 + 重点舆情」，聊天框里是对话 + 一条「选中事件」', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    // 时间轴（用户 2026-11-30：单条结论卡换成时间轴）；段头那颗按钮进完整列表，是这一层唯一的入口。
    expect(drawer(container).querySelector('.mi-analysis-drawer__timeline')).not.toBeNull()
    // 用户 2026-12-01「这个单独一行完整列表不要呀」：段头整行不存在，按钮挪到抽屉标题行里，
    // 一屏仍只有那一个入口。
    expect(drawer(container).querySelector('.mi-analysis-drawer__section-head')).toBeNull()
    const headButtons = [...drawer(container).querySelectorAll('.mi-agent-drawer__head-actions button')]
    expect(headButtons.map((button) => button.textContent?.trim() || button.getAttribute('aria-label'))).toEqual(['立即分析', '失败明细', '设置'])
    // 标题行里那颗按钮与标题同排：不再是时间轴上方独立一行。
    expect(drawer(container).querySelector('.mi-agent-drawer__head h2')?.textContent).toContain('AI 分析与舆情')
    expect(drawer(container).textContent).not.toContain('分析时间轴')
    // 单条结论卡已经不在抽屉里了。
    expect(drawer(container).querySelector('.mi-analysis-conclusion-card')).toBeNull()
    // 重点舆情：同一个节点从 agent 栏搬过来（不是复制一份）。
    expect(drawer(container).querySelector('.mi-news-sentiment')).not.toBeNull()
    expect(container.querySelectorAll('.mi-news-sentiment')).toHaveLength(1)
    // 对话不在抽屉里，舆情也不在聊天框里。
    expect(drawer(container).querySelector('.mi-analysis-chat')).toBeNull()
    // 抽屉在右缘时圆钮不渲染：先关抽屉，再开聊天框看它里面装的是什么。
    await act(async () => drawer(container).querySelector<HTMLButtonElement>('.mi-agent-drawer__head > .icon-button:last-of-type')!.click())
    await act(async () => container.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
    const sheet = container.querySelector('[data-agent-sheet]')!
    expect(sheet.querySelector('.mi-analysis-chat')).not.toBeNull()
    expect(sheet.querySelector('.mi-news-sentiment')).toBeNull()
    // 「选中事件」那一条只有一行：它在对话卡的第一行。
    expect(sheet.querySelectorAll('.mi-analysis-chat__binding')).toHaveLength(1)
  })

  it('X / Esc / 点遮罩三路都能关，关掉后焦点回把手', async () => {
    // X
    const viaX = await mountNarrow(908)
    await act(async () => grip(viaX).click())
    await act(async () => drawer(viaX).querySelector<HTMLButtonElement>('.mi-agent-drawer__head > .icon-button:last-of-type')!.click())
    expect(drawer(viaX).getAttribute('data-open')).toBe('false')
    expect(document.activeElement).toBe(grip(viaX))
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    // Esc
    const viaEsc = await mountNarrow(908)
    await act(async () => grip(viaEsc).click())
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(drawer(viaEsc).getAttribute('data-open')).toBe('false')
    expect(document.activeElement).toBe(grip(viaEsc))
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    // 点遮罩（并排档露出来的那半屏）：关一次，焦点回把手，遮罩自己跟着消失。
    const viaScrim = await mountNarrow(908)
    await act(async () => grip(viaScrim).click())
    expect(drawer(viaScrim).getAttribute('data-open')).toBe('true')
    await act(async () => scrim(viaScrim).click())
    expect(drawer(viaScrim).getAttribute('data-open')).toBe('false')
    expect(document.activeElement).toBe(grip(viaScrim))
    // 关掉就没有遮罩了：再点不到第二次（「恰好关一次」不是靠计数，是靠它已经不在了）。
    expect(viaScrim.querySelector('[data-analysis-drawer-scrim]')).toBeNull()
  })

  it('整幅档的遮罩压在抽屉下面：点了也点不到，关闭仍是 X 与 Esc', async () => {
    // 几何判据在样式里：抽屉 `width:100%` 盖满整幅，遮罩 z 比它低（层根 − 2 对 层根）。
    // happy-dom 不算几何，所以这里钉结构：两者都在、抽屉整幅、遮罩更低。
    const css = readCss()
    expect(css).toContain(".mi-agent-drawer[data-tier='full'] { width: 100%; box-shadow: none; }")
    expect(css).toMatch(/\.mi-agent-drawer__scrim \{[^}]*z-index: calc\(var\(--mi-layer-base, 994\) \+ var\(--mi-layer-slot\) \* 2\)/u)
    const container = await mountNarrow(748)
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-tier')).toBe('full')
    expect(container.querySelector('[data-analysis-drawer-scrim]')).not.toBeNull()
  })

  it('关着时抽屉不报 aria-modal、也没有遮罩', async () => {
    const container = await mountNarrow(908)
    expect(drawer(container).getAttribute('data-open')).toBe('false')
    expect(drawer(container).hasAttribute('aria-modal')).toBe(false)
    expect(container.querySelector('[data-analysis-drawer-scrim]')).toBeNull()
  })

  it('并排档开着时圆钮那块 inert：胶囊在遮罩之下，Tab 不该停在那儿', async () => {
    const container = await mountNarrow(908)
    const host = container.querySelector<HTMLElement>('[data-agent-control-host]')!
    expect(host.hasAttribute('inert')).toBe(false)
    await act(async () => grip(container).click())
    expect(host.hasAttribute('inert')).toBe(true)
    // 关掉就撤：胶囊回来，键盘又该能到它。
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(host.hasAttribute('inert')).toBe(false)
  })

  it('Esc 只关最上面一层：抽屉上还开着「AI 分析设置」时，第一下只关它', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    // 分析关着时结论卡上是「启用分析」：点了它，设置弹框在抽屉**之上**打开。
    const enable = [...container.querySelectorAll('button')]
      .find(button => button.textContent === portal.analysisTimeline.enableAnalysis)
    expect(enable).toBeDefined()
    await act(async () => enable!.click())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(document.body.querySelector('.ant-modal')).not.toBeNull()
    // 上面那层开着时，Esc 不该顺手把下面的抽屉也关掉（一层只关一层）。
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    // 上面那层用它的 ✕ 关掉：抽屉仍开着，Esc 又归抽屉了。
    await act(async () => document.body.querySelector<HTMLButtonElement>('.ant-modal-close')!.click())
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(drawer(container).getAttribute('data-open')).toBe('false')
  })

  it('靠哪一边只由一处常量决定，样式左右两套都在', async () => {
    // 用户 2026-11-24 改口：从右边出来、往左推。翻边只改这一处。
    expect(MARKET_ANALYSIS_DRAWER.edge).toBe('right')
    const css = readCss()
    // 两个边都有规则：翻边只改常量，不用再改样式。
    expect(css).toContain(".mi-agent-drawer[data-edge='left'] { left: 0;")
    expect(css).toContain(".mi-agent-drawer[data-edge='right'] { right: 0;")
    // 翻边只改常量：右缘那条规则的边框/阴影也按 data-edge 走，没有第二处写死。
    expect(css).toContain(".mi-agent-drawer[data-edge='right'] { right: 0; left: auto;")
    // 并排阈值：容器 ≥900 才并排（908 是 960 窗口的内容宽）。
    expect(MARKET_ANALYSIS_DRAWER.sideMinWidth).toBe(900)
    // 420 与 0.5 在 CSS 与 TS 各写一份，没有守卫就会漂：读样式断言两边相等。
    expect(ANALYSIS_DRAWER_SIZE.minimum).toBe(420)
    expect(ANALYSIS_DRAWER_SIZE.ratio).toBe(0.5)
    expect(css).toContain('--mi-analysis-drawer-width: 420px')
    expect(css).toContain('width: max(50%, var(--mi-analysis-drawer-width))')
    const container = await mountNarrow(908)
    expect(drawer(container).getAttribute('data-edge')).toBe('right')
    expect(grip(container).getAttribute('data-edge')).toBe('right')
  })
})

/**
 * 两个自绘层谁在上（用户 2026-11-27 真机）：**后开在上**，只有这一条规则。
 *
 * 症状：先开「AI 分析与舆情」抽屉，再点时间线节点开「分析详情」——详情被抽屉的遮罩压暗、点不动。
 * 根因不是哪一个数写错，是详情的 z（3）与抽屉遮罩（996）在**同一个层叠上下文**里直接比大小：
 * `__panes` / `__dashboard` 都只是 `position: relative`、z-index auto，没有形成层叠上下文。
 */
describe('两个自绘层：后开在上', () => {
  const timelineEntry = {
    id: 'mi-tl-1', eventGroupId: 'mi-eg-1', analysisRunId: 'mi-ar-1', kind: 'analysis', status: 'published',
    occurredAt: asOf, summaryRef: 'mi-as-1', safeTitle: '市场分析已生成', safeExcerpt: '结论正文。', version: 1
  }
  const agentAside = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer]')!
  const agentScrim = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer-scrim]')
  const detailPanel = (container: HTMLElement) => container.querySelector<HTMLElement>('.mi-analysis-drawer')
  const detailSlot = (container: HTMLElement) => container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout')?.getAttribute('data-detail-layer')
  const readCss = () => readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
  // 窄档里抽屉正文已经换成内嵌时间轴（用户 2026-11-30）：点一行＝开详情。
  // 完整列表仍在时间轴抽屉里，但那一层不再摆发送按钮。
  const settle = async (until: () => boolean) => {
    for (let tick = 0; tick < 12 && !until(); tick += 1) { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) }) }
  }
  const openDetailFromCard = async (container: HTMLElement) => {
    const bodyOf = () => container.querySelector<HTMLElement>('.mi-analysis-timeline__entry[data-entry-status]')
    await settle(() => bodyOf() !== null)
    const body = bodyOf()
    expect(body, '内嵌时间轴的可点行没出现（列表还没读到）').not.toBeNull()
    await act(async () => body!.click())
    await settle(() => detailPanel(container) !== null)
  }

  it('先开抽屉、再开详情：详情在上，抽屉那层让到下面', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    expect(agentAside(container).getAttribute('data-open')).toBe('true')
    await openDetailFromCard(container)
    expect(detailPanel(container)).not.toBeNull()
    // 后开的详情拿上面那个槽，先开的抽屉让到下面——两处都只报槽位，数字在样式表一处算。
    expect(agentAside(container).getAttribute('data-layer')).toBe('below')
    expect(agentScrim(container)?.getAttribute('data-layer')).toBe('below')
    expect(detailSlot(container)).toBe('above')
  })

  it('先开详情、再开抽屉：抽屉在上（同一条规则，反过来也照做）', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await openDetailFromCard(container)
    expect(detailPanel(container)).not.toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    expect(agentAside(container).getAttribute('data-open')).toBe('true')
    expect(agentAside(container).getAttribute('data-layer')).toBe('above')
    expect(detailSlot(container)).toBe('below')
  })

  it('详情不在 inert 子树里：抽屉开着时它仍可点（它挂在布局根上，不进 `__panes`）', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    // 抽屉开着时 `__panes` 整层 inert（遮罩压着它）。
    expect(container.querySelector('.mi-analysis-dashboard-layout__panes')!.hasAttribute('inert')).toBe(true)
    await openDetailFromCard(container)
    const panel = detailPanel(container)!
    expect(panel).not.toBeNull()
    // 详情自己不能在 inert 子树里，否则 z 再高也点不动——这正是 2026-11-27 真机的那一条。
    expect(panel.closest('[inert]')).toBeNull()
    // 而且它确实是布局根的直接孩子（不是从看板里挂出来的）。
    expect(panel.parentElement?.classList.contains('mi-analysis-dashboard-layout')).toBe(true)
  })

  it('槽位挂在布局根上，而且命中的就是样式表里那个祖先类', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    await openDetailFromCard(container)
    const host = container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout')!
    // 样式表里的选择器是 `.mi-analysis-dashboard-layout[data-detail-layer='above'] .mi-analysis-drawer`：
    // 属性挂在根上才命中；挂在 `__panes` 上时那条规则整条不生效（上一版就是这样，槽位等于没写）。
    expect(host.getAttribute('data-detail-layer')).toBe('above')
    expect(host.querySelector('.mi-analysis-drawer')).not.toBeNull()
    const css = readCss()
    expect(css).toContain(".mi-analysis-dashboard-layout[data-detail-layer='above'] .mi-analysis-drawer")
    expect(css).not.toContain(".mi-analysis-dashboard-layout__panes[data-detail-layer")
    expect(css).not.toContain(".mi-analysis-dashboard-layout__dashboard[data-detail-layer")
  })

  it('反向：抽屉在上时，一次 Esc 只关抽屉（详情让位），第二下才关详情', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await openDetailFromCard(container)
    expect(detailPanel(container)).not.toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    expect(agentAside(container).getAttribute('data-open')).toBe('true')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(agentAside(container).getAttribute('data-open')).toBe('false')
    expect(detailPanel(container)).not.toBeNull()
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(detailPanel(container)).toBeNull()
  })

  /**
   * 三条点击路：正文不是关闭靶子，两个遮罩各关各的（用户 2026-11-27「点详情正文把侧栏关掉」）。
   *
   * 这一组的价值不在「现在绿」：它钉住的是「点哪儿关哪一层」这条判据，谁以后给正文或祖先挂一个
   * 关闭手势，这三条里必有一条红。真机复现另有探针，见提交说明。
   */
  it('点详情正文：一层都不关（正文里点一下不是「点在层外」）', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    await openDetailFromCard(container)
    const body = detailPanel(container)!.querySelector<HTMLElement>('.mi-analysis-drawer__body')!
    expect(body, '详情正文没渲染出来，这条就测不到').not.toBeNull()
    // 真机一次点击是 pointerdown → mouseup → click 三发，别只发最后一发。
    await act(async () => { body.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true })) })
    await act(async () => { body.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true })) })
    await act(async () => { body.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(detailPanel(container), '点正文把详情自己关了').not.toBeNull()
    expect(agentAside(container).getAttribute('data-open'), '点正文把侧栏关了').toBe('true')
  })

  it('点详情遮罩：只关详情，侧栏留着', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    await openDetailFromCard(container)
    const scrim = container.querySelector<HTMLElement>('[data-mi-side-drawer-scrim]')
    expect(scrim, '详情开着就该有它自己的遮罩').not.toBeNull()
    await act(async () => scrim!.click())
    expect(detailPanel(container), '点了详情遮罩却没关详情').toBeNull()
    expect(agentAside(container).getAttribute('data-open'), '点详情遮罩连带把侧栏关了').toBe('true')
  })

  it('点侧栏遮罩：只关侧栏，详情留着（反序时侧栏在上，露出来的就是它的遮罩）', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await openDetailFromCard(container)
    // 反序：详情开着时再开抽屉 → 抽屉在上，它的遮罩盖住详情，点得到。
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    expect(agentAside(container).getAttribute('data-layer')).toBe('above')
    await act(async () => agentScrim(container)!.click())
    expect(agentAside(container).getAttribute('data-open'), '点了侧栏遮罩却没关侧栏').toBe('false')
    expect(detailPanel(container), '点侧栏遮罩连带把详情关了').not.toBeNull()
  })

  it('Esc 只关最上面那层：先关详情，第二下才关抽屉', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    await openDetailFromCard(container)
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(detailPanel(container)).toBeNull()
    expect(agentAside(container).getAttribute('data-open')).toBe('true')
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })) })
    expect(agentAside(container).getAttribute('data-open')).toBe('false')
  })

  /**
   * 抽屉自己那两套手势（右缘拖、两指横滑）**只在抽屉是最上面那层时**接。
   *
   * 真机（用户 2026-11-27）：「详情开着、抽屉关着」时在详情上按一下往左拖（选字、拖链接带一点位移），
   * 或者两指横滑一下，抽屉被拉出来——而它是**后开**的，槽位翻到 `above`，新挂上来那块遮罩压在详情上；
   * 下一次点详情正文命中的就是那块遮罩，抽屉被关掉。用户看到的是「点详情正文，下面那层关了」，
   * 真因是这一下本来就不归抽屉管：上面还压着一层，抽屉的手势不准越过它。
   */
  const stageStub = (width: number, height = 1440): void => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({})
    } as DOMRect)
  }
  const pointer = (type: string, clientX: number, clientY: number) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX, clientY, pointerId: 1, button: 0 })
  const wheel = async (deltaX: number, deltaY: number) => {
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { deltaX, deltaY }))
    })
  }
  /** 真机那个状态：抽屉开着 → 从结论卡开详情 → 关掉抽屉，只剩详情。 */
  const detailOnly = async (container: HTMLElement) => {
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    await openDetailFromCard(container)
    await act(async () => container.querySelector<HTMLButtonElement>('[data-analysis-drawer] ' + '.mi-agent-drawer__head > .icon-button:last-of-type')!.click())
    expect(detailPanel(container), '详情没了，这条就测不到').not.toBeNull()
    expect(agentAside(container).getAttribute('data-open')).toBe('false')
  }

  it('详情开着、抽屉关着：右缘按下往左拖，不能把抽屉从详情底下拉出来', async () => {
    stageStub(908)
    const container = await mountNarrow(908, [timelineEntry], true)
    await detailOnly(container)
    const root = container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout')!
    await act(async () => { root.dispatchEvent(pointer('pointerdown', 900, 300)) })  // 908 − 900 = 8：右缘起拖条
    await act(async () => { window.dispatchEvent(pointer('pointermove', 600, 300)) })
    await act(async () => { window.dispatchEvent(pointer('pointerup', 0, 0)) })
    expect(agentAside(container).getAttribute('data-open'), '在详情上拖一下就把抽屉拉出来了').toBe('false')
    // 拉出来还会把槽位翻上去，那块遮罩就会压在详情上——这正是用户看到的那一幕。
    expect(detailSlot(container)).toBe('above')
  })

  it('详情开着、抽屉关着：两指横滑不能把抽屉拉出来', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await detailOnly(container)
    await wheel(60, 0)
    expect(agentAside(container).getAttribute('data-open'), '在详情上横滑一下就把抽屉拉出来了').toBe('false')
    expect(detailSlot(container)).toBe('above')
  })

  /**
   * 反序（抽屉后开、在上）：横滑**能收、也能再开**——让路只对「压在上面」的那层，不对「有别的层开着」。
   *
   * 拖动那一路这里**不写「能收」**：`useAnalysisDrawerDrag` 在 `open === true` 时直接不接新拖动
   * （设计决定，收起走横滑或 X），给它编一条收起的期望就永远红。
   *
   * 边界：反序这条路径**真机不可达**（详情开着时把手在那棵 `inert` 子树里），本例是防御钉——
   * 它钉的是「判据按槽位来」，不是「这条路用户走得到」。
   */
  it('反序（抽屉在上）：横滑能收、也能再开（让路只看槽位，不看「有没有别层开着」）', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await openDetailFromCard(container)
    await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    expect(agentAside(container).getAttribute('data-layer')).toBe('above')
    await wheel(-60, 0)
    expect(agentAside(container).getAttribute('data-open'), '抽屉在上，横滑却收不掉它').toBe('false')
    expect(detailPanel(container), '收抽屉把下面那层详情也收了').not.toBeNull()
    await wheel(60, 0)
    expect(agentAside(container).getAttribute('data-open'), '抽屉在上，横滑却开不出来').toBe('true')
  })

  it('详情关掉之后，两套手势照旧能开抽屉（门只对「上面还压着一层」关）', async () => {
    const container = await mountNarrow(908, [timelineEntry], true)
    await detailOnly(container)
    await act(async () => container.querySelector<HTMLElement>('[data-mi-side-drawer-scrim]')!.click())
    expect(detailPanel(container)).toBeNull()
    await wheel(60, 0)
    expect(agentAside(container).getAttribute('data-open'), '详情关了，横滑也开不了抽屉').toBe('true')
  })
})

/**
 * 层序守卫：`marketAnalysisWorkspace.css` 里的层数字只在层根那几行。
 */
it('层序只在一处定义：z-index 全部由层根算出，基座只声明一次', async () => {
  const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
  const values = [...css.matchAll(/z-index:\s*([^;]+);/gu)].map(match => match[1].trim())
  expect(values.length).toBeGreaterThan(3)
  // 每个 z 都得是 var(...) 或 calc(var(...))：再写一个裸数，这条就红。
  expect(values.filter(value => !value.startsWith('var(') && !value.startsWith('calc(var('))).toEqual([])
  // 基座只声明一次；两层都留在 antd 1000 之下。
  const bases = [...css.matchAll(/--mi-layer-base:\s*(\d+)/gu)].map(match => Number(match[1]))
  expect(bases).toHaveLength(1)
  expect(bases[0]! + 3).toBeLessThan(1000)
})

/**
 * 宿主开的模态层要能把「圆钮不渲染」传下来（v3 复核第 ② 条）。
 *
 * 圆钮 z=1100，antd 抽屉 1000：不传就是压在模态层上的第二层入口。状态由**开抽屉的人**报上来，
 * 布局不猜 DOM 里有没有 `.ant-drawer`。
 */
describe('宿主模态层与圆钮', () => {
  it('看板报「我开着模态抽屉」，圆钮就撤掉', async () => {
    stubPlatform()
    // 窄档才有「圆钮压模态层」这回事：宽档的浮窗面板不是模态，圆钮照旧常驻。
    stubWidth(908)
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    // 用最小子组件扮演看板：它知道自己的抽屉开没开，把状态报上来。
    function ModalChild({ onModalLayerChange }: { onModalLayerChange?: (open: boolean) => void }) {
      return createElement('button', { 'data-open-modal': '', onClick: () => onModalLayerChange?.(true) }, 'open')
    }
    await act(async () => { root?.render(createElement(MarketAnalysisDashboardLayout, { text: portal, children: createElement(ModalChild) })) })
    expect(container.querySelector('[data-agent-floating-button]')).not.toBeNull()
    await act(async () => container.querySelector<HTMLButtonElement>('[data-open-modal]')!.click())
    expect(container.querySelector('[data-agent-floating-button]')).toBeNull()
  })

  it('看板把「设置 / 关键指标 / 政策详情」三层并起来报，不去 DOM 里猜', async () => {
    // 为什么用源码断言：把真实设置抽屉打开会连带挂载四屏设置面板（各自要真实读口），
    // 这条要钉的是「三层状态并成一个、报给宿主」这个结构事实，不是那四屏怎么画。
    const source = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx'), 'utf8')
    expect(source).toContain('const dashboardModalOpen = settingsDrawerOpen || indicatorDrawerOpen || policyDrawer.open')
    expect(source).toContain('onModalLayerChange?.(dashboardModalOpen)')
    // 不许改成「看 DOM 里有没有 .ant-drawer」：那是猜，抽屉还没挂上来时就漏。
    expect(source).not.toContain("querySelector('.ant-drawer")
  })
})

/**
 * v4 拖动：右缘起拖条（0–24 全高，刨掉底部胶囊 40×40）＋ 界面其余地方（> 8px 且 ≥ 1.5 × 竖直）
 * ＋ 跟手 1:1 ＋ 吸附线 = 抽屉宽 ÷ 3（并排 151.33、整幅 250）。
 *
 * 判据在 `analysisDrawerDrag.ts`（纯函数），这里钉的是「接上之后行为对不对」。
 * 舞台矩形用 908（960 窗口的内容宽）/ 748（800 窗口）两档；底部胶囊是 `position: fixed`，
 * 命中矩形按视口算：水平居中 40、距底 12。
 */
describe('v4 拖动：起拖条、跟手与吸附', () => {
  const drawerEl = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer]')!
  const rootEl = (container: HTMLElement) => container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout')!

  function stubStage(width: number, height = 1440): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({})
    } as DOMRect)
  }
  const pointer = (type: string, clientX: number, clientY: number) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX, clientY, pointerId: 1, button: 0 })
  const press = async (container: HTMLElement, x: number, y: number) => {
    await act(async () => { rootEl(container).dispatchEvent(pointer('pointerdown', x, y)) })
  }
  const moveTo = async (x: number, y: number) => {
    await act(async () => { window.dispatchEvent(pointer('pointermove', x, y)) })
  }
  const release = async () => {
    await act(async () => { window.dispatchEvent(pointer('pointerup', 0, 0)) })
  }
  /**
   * 抽屉相对自己宽度的位移（%）：**100 = 完全在右缘外（合上）、0 = 完全进来（开着）**。
   * 断这个数而不是断 transform 字符串——字符串在方向写反时照样「对」，2026-11-24 真机就是这么漏的。
   */
  const slidePercent = (container: HTMLElement) => {
    const transform = drawerEl(container).style.transform
    const percent = Number(/translateX\((-?[\d.]+)%\)/u.exec(transform)?.[1])
    expect(Number.isFinite(percent), `transform 里没有百分比：${transform}`).toBe(true)
    return percent
  }

  it('右缘起拖：左移 100 跟手 1:1，松手不到吸附线回弹', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    expect(drawerEl(container).getAttribute('data-open')).toBe('false')
    await press(container, 900, 400)   // 908 − 900 = 8 ≤ 24：起拖条
    await moveTo(800, 400)             // 左移 100
    expect(drawerEl(container).getAttribute('data-drag')).toBe('true')
    // 跟手：拉出 100 → 还剩 354 / 454 在右缘外 → 从右滑进来、右边不再漏看板。
    expect(slidePercent(container)).toBeCloseTo(((454 - 100) / 454) * 100, 2)
    await release()
    // 100 < 454 ÷ 3 = 151.33：回弹收起，带 160ms 过渡。
    expect(drawerEl(container).getAttribute('data-open')).toBe('false')
    expect(drawerEl(container).getAttribute('data-settling')).toBe('true')
  })

  it('松手 152 吸附展开、151 回弹（并排档：454 ÷ 3 = 151.33）', async () => {
    stubStage(908)
    const open = await mountNarrow(908)
    await press(open, 900, 400)
    await moveTo(748, 400)             // 左移 152 ≥ 151.33
    await release()
    expect(drawerEl(open).getAttribute('data-open')).toBe('true')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const rebound = await mountNarrow(908)
    await press(rebound, 900, 400)
    await moveTo(749, 400)             // 左移 151 < 151.33
    await release()
    expect(drawerEl(rebound).getAttribute('data-open')).toBe('false')
  })

  it('整幅档的吸附线是页宽 ÷ 3：250 展开、249 回弹', async () => {
    stubStage(748)
    const open = await mountNarrow(748)
    expect(drawerEl(open).getAttribute('data-tier')).toBe('full')
    await press(open, 740, 400)        // 748 − 740 = 8 ≤ 24
    await moveTo(490, 400)             // 左移 250 ≥ 249.33
    await release()
    expect(drawerEl(open).getAttribute('data-open')).toBe('true')
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const rebound = await mountNarrow(748)
    await press(rebound, 740, 400)
    await moveTo(491, 400)             // 左移 249 < 249.33
    await release()
    expect(drawerEl(rebound).getAttribute('data-open')).toBe('false')
  })

  it('跟手位移夹在抽屉宽：拖 400 也只到 454（max(50%, 420)）', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    await press(container, 900, 400)
    await moveTo(600, 400)             // 左移 300
    expect(slidePercent(container)).toBeCloseTo(((454 - 300) / 454) * 100, 2)
    await moveTo(300, 400)             // 左移 600 → 夹到 454
    expect(slidePercent(container)).toBe(0)
  })

  it('起拖条要左移 ≥ 4px：3px 不动', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    await press(container, 900, 400)
    await moveTo(897, 400)             // 左移 3
    expect(drawerEl(container).getAttribute('data-drag')).toBeNull()
    // 没起拖：抽屉仍在右缘外（100%），一点都没露出来。
    expect(slidePercent(container)).toBe(100)
  })

  it('界面中部：横向 12 竖直 3 拉抽屉；横向 12 竖直 10 不拉、交给滚动', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    await press(container, 500, 300)   // 界面中部，不是起拖条
    await moveTo(488, 303)             // 12 > 8 且 12 ≥ 4.5
    expect(drawerEl(container).getAttribute('data-drag')).toBe('true')
    expect(slidePercent(container)).toBeCloseTo(((454 - 12) / 454) * 100, 2)
    await release()
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const vertical = await mountNarrow(908)
    await press(vertical, 500, 300)
    await moveTo(488, 310)             // 12 ≥ 15？不成立 → 不抢
    expect(drawerEl(vertical).getAttribute('data-drag')).toBeNull()
    expect(slidePercent(vertical)).toBe(100)
  })

  it('按在圆钮上拖 200 不起拖，点它仍然开聊天框', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    // 胶囊命中矩形：水平居中 40、距底 12 → 视口 1024×768 下是 492..532 × 716..756。
    await press(container, 512, 730)
    await moveTo(312, 730)             // 拖 200
    expect(drawerEl(container).getAttribute('data-drag')).toBeNull()
    expect(drawerEl(container).getAttribute('data-open')).toBe('false')
    await act(async () => container.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
    expect(container.querySelector('[data-agent-sheet]')?.getAttribute('data-open')).toBe('true')
  })

  it('聊天框开着时右缘拖 200 不动（两个面互斥，先关它）', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    await act(async () => container.querySelector<HTMLButtonElement>('[data-agent-floating-button]')!.click())
    await press(container, 900, 400)
    await moveTo(700, 400)
    expect(drawerEl(container).getAttribute('data-drag')).toBeNull()
    expect(drawerEl(container).getAttribute('data-open')).toBe('false')
  })

  it('拖动期间禁止选中文字、touch-action 是 pan-y，松手即撤', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    const root = rootEl(container)
    expect(root.style.userSelect).toBe('')
    await press(container, 900, 400)
    await moveTo(800, 400)
    expect(root.style.userSelect).toBe('none')
    expect(root.style.touchAction).toBe('pan-y')
    await release()
    expect(root.style.userSelect).toBe('')
    expect(root.style.touchAction).toBe('')
  })

  it('拖出后指针离开不收回：只有 X 与 Esc 能关', async () => {
    stubStage(908)
    const container = await mountNarrow(908)
    await press(container, 900, 400)
    await moveTo(700, 400)
    await release()
    expect(drawerEl(container).getAttribute('data-open')).toBe('true')
    await act(async () => { rootEl(container).dispatchEvent(new Event('pointerleave', { bubbles: true })) })
    expect(drawerEl(container).getAttribute('data-open')).toBe('true')
  })
})

/**
 * 抽屉里的舆情：**真实数据量**（用户给的是 7–12 条，不是两三条夹具）。
 *
 * 之前那一版「只有筛选按钮、下面一片空白」的根因是卡没有确定高度：卡内部的 `__drivers`
 * （`flex: 1; min-height: 0`）被压成 0。所以这条断的不是「渲染了」，而是**行数 = 数据条数**。
 */
it('抽屉里的舆情行数 = 数据条数（12 条，一条不少）', async () => {
  const items = Array.from({ length: 12 }, (_, index) => ({
    itemId: `item-${index}`,
    title: `舆情 ${index}`,
    sourceId: 'source-a',
    sourceName: '来源 A',
    publishedAt: asOf,
    scoredAt: asOf,
    polarity: 'neutral',
    strength: 3,
    confidence: 80,
    symbols: [],
    reasonCode: 'rule',
    engine: 'rules',
    caveats: []
  }))
  stubWidth(908)
  stubPlatform(items)
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => {
    root?.render(createElement(MarketAnalysisDashboardLayout, {
      text: portal,
      children: createElement(CryptoIntelligenceDashboard, { ...dashboardProps } as never)
    }))
  })
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
  const drawerNode = container.querySelector('[data-analysis-drawer]')!
  const rows = drawerNode.querySelectorAll('.mi-agent-drawer__news .mi-news-sentiment__drivers > button')
  expect(rows).toHaveLength(12)
})

/**
 * 触摸板两指横向滑（用户 2026-11-24）：往左滑弹出右侧抽屉，开着时反向滑收起。
 *
 * **符号按 macOS 默认「自然滚动」**：手指往左滑 = `deltaX > 0`（内容跟着手指走）。
 * 关掉自然滚动会反向——真机方向反了，把 `useAnalysisDrawerWheel` 里那两个比较对调，别动别处。
 *
 * 只认横向为主（`|deltaX| > |deltaY| × 1.5`）、累计 40px、间隔 < 200ms 算同一段手势；
 * 到阈值那一发才 `preventDefault()`。
 */
describe('触摸板横向滑动开合', () => {
  const wheel = async (deltaX: number, deltaY: number) => {
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { deltaX, deltaY }))
    })
  }
  const drawerOf = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer]')!

  it('横 60 竖 0 → 打开', async () => {
    const container = await mountNarrow(908)
    expect(drawerOf(container).getAttribute('data-open')).toBe('false')
    await wheel(60, 0)
    expect(drawerOf(container).getAttribute('data-open')).toBe('true')
  })

  it('横 30 竖 0 → 不动（累计没到 40）', async () => {
    const container = await mountNarrow(908)
    await wheel(30, 0)
    expect(drawerOf(container).getAttribute('data-open')).toBe('false')
  })

  it('横 20 竖 20 → 不动（竖直为主，那是滚页面）', async () => {
    const container = await mountNarrow(908)
    await wheel(20, 20)
    expect(drawerOf(container).getAttribute('data-open')).toBe('false')
  })

  it('竖 60 → 只滚页面，抽屉不动', async () => {
    const container = await mountNarrow(908)
    await wheel(0, 60)
    expect(drawerOf(container).getAttribute('data-open')).toBe('false')
  })

  it('横 60 再横 60（同一段手势）→ 只打开一次，不会来回切', async () => {
    const container = await mountNarrow(908)
    await wheel(60, 0)
    expect(drawerOf(container).getAttribute('data-open')).toBe('true')
    await wheel(60, 0)
    expect(drawerOf(container).getAttribute('data-open')).toBe('true')
  })

  it('开着时反向滑 60 → 关上', async () => {
    const container = await mountNarrow(908)
    await wheel(60, 0)
    expect(drawerOf(container).getAttribute('data-open')).toBe('true')
    await wheel(-60, 0)
    expect(drawerOf(container).getAttribute('data-open')).toBe('false')
  })
})
