// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import { CryptoIntelligenceDashboard } from './CryptoIntelligenceDashboard'
import { ANALYSIS_DRAWER_DRAG, ANALYSIS_DRAWER_SIZE, drawerWidthFor, sideDrawerWidth } from './analysisDrawerDrag'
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

describe('宽档右栏（用户 2026-12-01 / 2026-12-11 改口径）', () => {
  it('殿在右栏（栏头之下），不在看板卡槽；任一宽度只有 1 个殿根', async () => {
    stubWidth(1680)
    const container = await mount([{
      id: 'mi-tl-wide', eventGroupId: 'mi-eg-wide', analysisRunId: 'mi-ar-wide', kind: 'analysis',
      status: 'published', occurredAt: asOf, summaryRef: 'mi-as-wide', safeTitle: '市场分析已生成',
      safeExcerpt: '结论正文。', version: 1
    }])
    const rail = container.querySelector('.mi-analysis-agent-workspace')
    expect(rail, '宽档右栏没渲染').not.toBeNull()
    // 2026-12-11：同一个节点只挂一处——右栏的殿（`[data-agent-hall]`），不再走两次 portal 进看板卡槽。
    const hall = rail!.querySelector('[data-agent-hall]')
    expect(hall, '右栏没有殿').not.toBeNull()
    expect(hall!.querySelector('.mi-analysis-drawer__timeline')).not.toBeNull()
    expect(container.querySelector('[data-dashboard-conclusion-slot] .mi-analysis-drawer__timeline'), '殿又挂进了看板卡槽').toBeNull()
    expect(container.querySelectorAll('.mi-analysis-drawer__timeline'), '殿根不止一个').toHaveLength(1)
    // 旧时间轴不许再渲染（两套同时画就是用户看到的「字压字」）。
    expect(container.querySelector('.mi-analysis-timeline'), '旧时间轴还在渲染').toBeNull()
    // 单条结论卡不在宽档常驻。
    expect(rail!.querySelector('.mi-analysis-conclusion-card')).toBeNull()
    // 四颗动作在块自己头上（宽档没有抽屉标题行可挂）：立即分析 / 生成帖子 / 失败明细 / 设置。
    // 「生成帖子」是 2026-12-13 定成标准流程的（`4146df3f1`），不再是测试链路。
    const actions = [...hall!.querySelectorAll('.mi-analysis-drawer__section-head button')]
    expect(actions.map((button) => button.textContent?.trim() || button.getAttribute('aria-label')))
      .toEqual(['立即分析', '生成帖子', '失败明细', '设置'])
    // 重点舆情仍在下面。
    expect(rail!.querySelector('.mi-news-sentiment')).not.toBeNull()
  })

  // 用户 2026-12-01 真机「这里的不能滚动」：结构对、滚动链断在**两步 portal 的中间层**上。
  // 2026-12-11 改成一层：殿直接挂在右栏里，中间不再有挂点。
  it('右栏三段各占各的：空挂点不抢高度、殿根有底色且被裁住（真机文字互叠）', async () => {
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
    // ① 栏头挂点（看板结论卡的位置）不再占三分之一：殿已挪到 __hall。
    const slot = css.match(/\.mi-analysis-agent-workspace > \[data-dashboard-policy-slot\] \{([^}]*)\}/)
    expect(slot, '栏头挂点规则不见了').not.toBeNull()
    expect(slot![1]).toMatch(/flex:\s*0 0 auto/)
    // ② 殿容器不许把内容画到自己的盒子外面。
    const hall = css.match(/\.mi-analysis-agent-workspace__hall \{([^}]*)\}/)
    expect(hall, '殿容器规则不见了').not.toBeNull()
    expect(hall![1]).toMatch(/position:\s*relative/)
    expect(hall![1]).toMatch(/overflow:\s*hidden/)
    // ③ 殿根自己也要不透明底：容器被压矮时，透出来的就是下面那列（用户截图「字叠在一起」）。
    const root = css.match(/\.mi-analysis-agent-workspace__hall > \.mi-analysis-drawer__timeline \{([^}]*)\}/)
    expect(root, '殿根的底色规则不见了').not.toBeNull()
    expect(root![1]).toMatch(/background:\s*var\(--surface\)/)
    expect(root![1]).toMatch(/overflow-y:\s*auto/)
  })

  it('≤1303 抽屉不整幅：宽 = min(max(stage×0.55, 520), 900)，且小于页宽', async () => {
    for (const width of [748, 960, 1303]) {
      const drawerWidth = drawerWidthFor({ tier: 'full', stageWidth: width })
      expect(drawerWidth).toBe(Math.min(Math.max(width * 0.55, 520), 900))
      expect(drawerWidth, `${width} 宽下抽屉等于整幅了`).toBeLessThan(width)
    }
    // 1303 → 716.65；748 → 520；上限 900 在 1720 才触发（但 >1303 走右栏）。
    expect(drawerWidthFor({ tier: 'full', stageWidth: 1303 })).toBeCloseTo(716.65, 2)
    expect(drawerWidthFor({ tier: 'full', stageWidth: 1720 })).toBe(900)
    expect(drawerWidthFor({ tier: 'full', stageWidth: 748 })).toBe(520)
    expect(drawerWidthFor({ tier: 'full', stageWidth: 960 })).toBe(528)
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
    // 该红：改回 100% 即红。
    expect(css).not.toContain(".mi-agent-drawer[data-tier='full'] { width: 100%")
    expect(css).not.toMatch(/@container mi-analysis-dashboard \(max-width: 1303px\) \{[^}]*\.mi-agent-drawer \{ width: 100%/u)
  })

  it('三档殿根数：1694 恒 1；1303 / 1080 关着 0、打开 1', async () => {
    stubWidth(1694)
    const wide = await mount()
    expect(wide.querySelectorAll('.mi-analysis-drawer__timeline'), '1694 宽档殿根数').toHaveLength(1)
    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()

    for (const width of [1303, 1080]) {
      const compact = await mountNarrow(width)
      expect(compact.querySelectorAll('.mi-analysis-drawer__timeline'), `${width} 关着不该挂载殿`).toHaveLength(0)
      await act(async () => compact.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
      expect(compact.querySelectorAll('.mi-analysis-drawer__timeline'), `${width} 打开后殿根数`).toHaveLength(1)
      // 抽屉里也只有殿，不许旧时间轴和后它并排（2026-12-11 真机「字压字」）。
      expect(compact.querySelector('.mi-analysis-timeline'), `${width} 抽屉里还有旧时间轴`).toBeNull()
      await act(async () => root?.unmount())
      root = undefined
      document.body.replaceChildren()
    }
  })

  it('殿只隔一层就挂在栏里，样式把高度一路让下去且不透明', async () => {
    stubWidth(1680)
    const container = await mount([{
      id: 'mi-tl-chain', eventGroupId: 'mi-eg-chain', analysisRunId: 'mi-ar-chain', kind: 'analysis',
      status: 'published', occurredAt: asOf, summaryRef: 'mi-as-chain', safeTitle: '市场分析已生成',
      safeExcerpt: '结论正文。', version: 1
    }])
    const hall = container.querySelector('[data-agent-hall]')
    expect(hall, '右栏没有殿').not.toBeNull()
    const timeline = hall!.querySelector('.mi-analysis-drawer__timeline')
    expect(timeline, '栏里没有时间轴').not.toBeNull()
    // 链只有一条：殿容器 > 时间轴。中间再包一层，那条 flex 高度链就断在它那里。
    expect(timeline!.parentElement).toBe(hall)
    const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
    const rule = css.match(/\.mi-analysis-agent-workspace__hall \{([^}]*)\}/)
    expect(rule, '殿容器的高度链规则不见了').not.toBeNull()
    expect(rule![1]).toMatch(/display:\s*flex/)
    expect(rule![1]).toMatch(/flex-direction:\s*column/)
    expect(rule![1]).toMatch(/min-height:\s*0/)
    expect(rule![1]).toMatch(/flex:\s*1 1 0/)
    // 不透明底：下面就是看板列，透过去会串。
    expect(rule![1]).toMatch(/background:\s*var\(--surface\)/)
    expect(rule![1]).toMatch(/overflow:\s*hidden/)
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
})
it('量窄档用的数字，与样式表那条容器查询同值', async () => {
  // 两个来源会漂：CSS 改了数、JS 还按老数切，抽屉就出现在「两栏其实已经并排」的宽度上。
  const css = readFileSync(join(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/marketAnalysisWorkspace.css'), 'utf8')
  const cssMax = Number(/@container mi-analysis-dashboard \(max-width: (\d+)px\)/.exec(css)?.[1])
  expect(cssMax).toBeGreaterThan(0)
  expect(MARKET_ANALYSIS_COMPACT_MAX_WIDTH).toBe(cssMax)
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

  it('960 档：≤1303 属单栏，抽屉整幅（并排覆盖档已退休）', async () => {
    const container = await mountNarrow(960)
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    // 2026-12-11：960 ≤ 1303 是单栏，抽屉一律整幅——不再是「覆盖右半、看板不重排」。
    expect(drawer(container).getAttribute('data-tier')).toBe('full')
    expect(drawer(container).getAttribute('aria-modal')).toBe('true')
    expect(container.querySelector('[data-analysis-drawer-scrim]')).not.toBeNull()
    expect(panes(container).hasAttribute('inert')).toBe(true)
    // 宽度由函数算：半屏、上限 860，**不是整幅**（用户 2026-12-11）。
    expect(drawerWidthFor({ tier: 'full', stageWidth: 960 })).toBe(528)
    const css = readCss()
    expect(css).toContain(".mi-agent-drawer[data-tier='full'] { width: min(max(55%, 520px), 900px); box-shadow: none; }")
  })

  it('800 档：整幅遮盖（等于切视图），看板 inert、圆钮不渲染', async () => {
    const container = await mountNarrow(748)
    expect(drawer(container).getAttribute('data-tier')).toBe('full')
    await act(async () => grip(container).click())
    expect(drawer(container).getAttribute('data-open')).toBe('true')
    // 整幅档是模态：有遮罩、看板不可聚焦；旧本地会话面（含它的入口）已退休，不再需要「撤掉圆钮」这一层。
    expect(container.querySelector('[data-analysis-drawer-scrim]')).not.toBeNull()
    expect(panes(container).hasAttribute('inert')).toBe(true)
    // 整幅档盖住整幅、图标栏也 inert：这一档才报 `aria-modal`。
    expect(drawer(container).getAttribute('aria-modal')).toBe('true')
    expect(container.querySelector('.mi-analysis-chat')).toBeNull()
    expect(readCss()).toContain(".mi-agent-drawer[data-tier='full'] { width: min(max(55%, 520px), 900px); box-shadow: none; }")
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

  it('完整列表仍能从标题行那一颗按钮打开，且没有第二个入口', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    // 内嵌时间轴自己不再有段头行：那一行整行不存在（用户 2026-12-01「这个单独一行完整列表不要呀」）。
    expect(container.querySelector('.mi-analysis-drawer__section-head')).toBeNull()
    // 标题行四颗（2026-12-13 起多一颗「生成帖子」，`4146df3f1`）：立即分析、生成帖子、失败明细、设置，
    // 各一颗，没有重复入口。
    const headButtons = [...container.querySelectorAll('.mi-agent-drawer__head-actions button')]
    expect(headButtons.map((button) => button.textContent?.trim() || button.getAttribute('aria-label'))).toEqual(['立即分析', '生成帖子', '失败明细', '设置'])
    await act(async () => (headButtons[2] as HTMLButtonElement).click())
    for (let tick = 0; tick < 12 && document.body.querySelector('.mi-analysis-timeline-drawer') === null; tick += 1) {
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
    }
    // 完整列表抽屉（成功/失败两页签）确实开出来了。
    const fullList = document.body.querySelector('.mi-analysis-timeline-drawer')
    expect(fullList).not.toBeNull()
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
    expect(css).toContain(".mi-agent-drawer[data-tier='full'] { width: min(max(55%, 520px), 900px); box-shadow: none; }")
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

  it('Esc 只关最上面一层：抽屉上还开着「AI 分析设置」时，第一下只关它', async () => {
    const container = await mountNarrow(908)
    await act(async () => grip(container).click())
    // 2026-12-11：抽屉内容换成殿之后，没有旧的「启用分析」卡；改用标题行那颗「设置」，
    // 打开的仍是同一个设置弹框（这一条测的是 Esc 一层只关一层，不关心入口）。
    const settingsButton = [...container.querySelectorAll<HTMLButtonElement>('.mi-agent-drawer__head-actions button')].at(-1)
    expect(settingsButton).toBeDefined()
    await act(async () => settingsButton!.click())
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
    // 2026-12-11：并排覆盖档退休，阈值与单栏断点同值（1303），不再另造第二个数。
    expect(MARKET_ANALYSIS_DRAWER.sideMinWidth).toBe(MARKET_ANALYSIS_COMPACT_MAX_WIDTH)
    expect(MARKET_ANALYSIS_DRAWER.sideMinWidth).toBe(1303)
    // 520 与 0.55 在 CSS 与 TS 各写一份，没有守卫就会漂：读样式断言两边相等。
    expect(ANALYSIS_DRAWER_SIZE.minimum).toBe(520)
    expect(ANALYSIS_DRAWER_SIZE.ratio).toBe(0.55)
    expect(css).toContain('--mi-analysis-drawer-width: 520px')
    expect(css).toContain('width: max(50%, var(--mi-analysis-drawer-width))')
    const container = await mountNarrow(908)
    expect(drawer(container).getAttribute('data-edge')).toBe('right')
    expect(grip(container).getAttribute('data-edge')).toBe('right')
  })
})

/**
 * 两个自绘层谁在上（用户 2026-11-27 真机）：**后开在上**，只有这一条规则。
 *
 * 症状：先开「十二生肖殿」抽屉，再点时间线节点开「分析详情」——详情被抽屉的遮罩压暗、点不动。
 * 根因不是哪一个数写错，是详情的 z（3）与抽屉遮罩（996）在**同一个层叠上下文**里直接比大小：
 * `__panes` / `__dashboard` 都只是 `position: relative`、z-index auto，没有形成层叠上下文。
 */
// 2026-12-11：抽屉内容已由旧时间轴换成殿（ZodiacHallContainer），这组用例守的是
// 「旧时间轴节点打开分析详情」的两层让位，行为对象已不存在；先跳过，待殿线把同样的
// 「后开在上」用殿自己的详情面板补回。
describe.skip('两个自绘层：后开在上（旧抽屉内容已被殿替换）', () => {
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
    // 2026-12-11：单栏关着不挂载殿（挂载 0），所以可点行只在抽屉打开时存在。
    // 需要「先有详情」的用例：临时开抽屉拿到行、点开详情、再把抽屉关回去，恢复用例前提。
    const drawerOpen = () => agentAside(container).getAttribute('data-open') === 'true'
    const needOpen = !drawerOpen()
    if (needOpen) await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__grip')!.click())
    const bodyOf = () => container.querySelector<HTMLElement>('.mi-analysis-timeline__entry[data-entry-status]')
    await settle(() => bodyOf() !== null)
    const body = bodyOf()
    expect(body, '内嵌时间轴的可点行没出现（列表还没读到）').not.toBeNull()
    await act(async () => body!.click())
    await settle(() => detailPanel(container) !== null)
    if (needOpen) {
      await act(async () => container.querySelector<HTMLButtonElement>('.mi-agent-drawer__head > .icon-button:last-of-type')!.click())
      expect(drawerOpen(), '详情拿到后没把抽屉关回去').toBe(false)
    }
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
 * 拖拽（v4）在并排覆盖档退休后不可达（用户 2026-12-11）：单栏抽屉一律整幅，右缘没有可拖的余量。
 * 所以手柄不再挂拖动热区、指针按下不跟手；跟手与吸附的判据仍留在 analysisDrawerDrag.ts，代码不删、留待翻案。
 *
 * 原来 6 条拖拽用例守的是并排覆盖档（908 舞台、454 宽、151.33 吸附线）的数值契约——该形态已退休，
 * 由下面两条接管：一、整幅档没有拖拽手柄、指针拖不动；二、宽度只由 drawerWidthFor / sideDrawerWidth 给。
 */
describe('整幅档没有可拖的余量（并排覆盖档退休 2026-12-11）', () => {
  const drawerEl = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-analysis-drawer]')!
  const rootEl = (container: HTMLElement) => container.querySelector<HTMLElement>('.mi-analysis-dashboard-layout')!
  const pointer = (type: string, clientX: number, clientY: number) =>
    Object.assign(new Event(type, { bubbles: true, cancelable: true }), { clientX, clientY, pointerId: 1, button: 0 })
  function stubStage(width: number, height = 1440): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0, toJSON: () => ({})
    } as DOMRect)
  }

  it('整幅档：不出现拖拽手柄，右缘按下一路左移也拉不开、不跟手', async () => {
    stubStage(MARKET_ANALYSIS_COMPACT_MAX_WIDTH)
    const container = await mountNarrow(MARKET_ANALYSIS_COMPACT_MAX_WIDTH)
    expect(container.querySelector('[data-drag-handle]'), '整幅档还挂着拖拽手柄').toBeNull()
    await act(async () => { rootEl(container).dispatchEvent(pointer('pointerdown', MARKET_ANALYSIS_COMPACT_MAX_WIDTH - 8, 400)) })
    await act(async () => { window.dispatchEvent(pointer('pointermove', 600, 400)) })
    await act(async () => { window.dispatchEvent(pointer('pointerup', 0, 0)) })
    expect(drawerEl(container).getAttribute('data-open'), '指针一拖就把抽屉拉开了').toBe('false')
    expect(drawerEl(container).style.transform, '指针拖动被接上了（整幅档没有可拖的余量）').toBe('translateX(100%)')
  })

  it('宽度只由函数给：单栏档 = min(max(stage×0.55,520),900)，不是舞台宽', () => {
    expect(drawerWidthFor({ tier: 'full', stageWidth: MARKET_ANALYSIS_COMPACT_MAX_WIDTH }))
      .toBe(Math.min(Math.max(MARKET_ANALYSIS_COMPACT_MAX_WIDTH * 0.55, 520), 900))
    expect(drawerWidthFor({ tier: 'full', stageWidth: 960 })).toBe(528)
    expect(sideDrawerWidth(MARKET_ANALYSIS_COMPACT_MAX_WIDTH))
      .toBe(Math.max(MARKET_ANALYSIS_COMPACT_MAX_WIDTH * ANALYSIS_DRAWER_SIZE.ratio, ANALYSIS_DRAWER_SIZE.minimum))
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
