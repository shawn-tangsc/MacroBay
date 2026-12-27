import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { oxWorkbenchText } from '../../i18n/oxWorkbenchText'
import { eventWatchCapabilityManifest } from '../../capability.manifest'

const DIR = join(process.cwd(), 'capabilities/event-watch/ui/workbench')

describe('丑牛 · 事件工作台：形状与口径', () => {
  it('两语文案键集与数组长度一致', () => {
    const zh = oxWorkbenchText['zh-CN']
    const en = oxWorkbenchText['en-US']
    const shape = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(shape)
      if (value !== null && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, shape((value as Record<string, unknown>)[key])]))
      }
      return typeof value
    }
    expect(shape(zh)).toEqual(shape(en))
    expect(zh.queue.rows).toHaveLength(6)
    expect(zh.queue.title).toContain('未来 24 小时')
    expect(en.queue.title).toContain('24h')
  })

  it('事件清单按一天分组且一级指标只出一组；队列是未来 24 小时', () => {
    const t = oxWorkbenchText['zh-CN']
    expect(t.events.titleTemplate).toContain('{day}')
    expect(t.events.groupTier1).toContain('一级指标')
    const source = readFileSync(join(DIR, 'oxWorkbenchPanels.tsx'), 'utf8')
    expect(source).toContain('dayGroupsOf')
    expect(source).not.toContain('一级指标 · 3')
    expect(source).toContain('onSelectDay')
    expect(readFileSync(join(DIR, 'oxWorkbenchModel.ts'), 'utf8')).toContain("key: 'tier1'")
    expect(readFileSync(join(DIR, 'useOxWorkbenchLive.ts'), 'utf8')).toContain('macroEconomicCalendarClient.queryMonth')
    expect(readFileSync(join(DIR, 'oxWorkbenchModel.ts'), 'utf8')).toContain("event.tier === 1 || event.tier === 2 || event.importance === 'high'")
  })

  it('发布队列空状态按设计：24 小时圆环 + 空时间轴 + 原句文案，没有按钮或假行', () => {
    const panels = readFileSync(join(DIR, 'OxWorkbenchPanels.tsx'), 'utf8')
    expect(panels).toContain('function QueueEmpty')
    expect(panels).toContain('qe-ring')
    expect(panels).toContain('qe-axis')
    expect(panels).toContain('queue-body is-empty')
    const emptyCss = readFileSync(join(DIR, 'oxWorkbenchQueueEmpty.css'), 'utf8')
    expect(emptyCss).toContain('.ox-workbench .queue-body.is-empty')
    expect(emptyCss).toContain('.qe-track')
    expect(emptyCss).toContain('.q-empty-msg')
    const text = oxWorkbenchText['zh-CN']
    expect(text.queue.empty).toBe('未来 24 小时没有已录入的发布')
  })

  it('主页动效与巳蛇/申猴一致：粒子网、圈速、减少动效与停动都在（光柱 .beam 按用户 2026-12-27 要求去掉）', () => {
    const css = readFileSync(join(DIR, 'oxWorkbench.css'), 'utf8')
    expect(css).toContain('.ox-workbench .stage-canvas')
    expect(css).not.toContain('.ox-workbench .holo .beam')
    expect(css).toContain('ox-wb-breathe 4.2s')
    expect(css).not.toContain('ox-wb-beamPulse')
    expect(css).toContain('prefers-reduced-motion')
    expect(css).toContain('ox-wb-paused')
    expect(css).toContain('overflow-y:auto')
    expect(css).toContain('.cal-cell.sel')
    expect(css).not.toMatch(/(^|[^.])\.ox-workbench\s+\/\*/u)
  })

  it('钟表与数字看板共用同一组件和读口，不再复刻一份静态钟', () => {
    const source = readFileSync(join(DIR, 'OxWorkbenchClock.tsx'), 'utf8')
    expect(source).toContain("from '../clock/ClockCardSlot'")
    expect(source).toContain('<ClockCardSlot')
    expect(source).toContain('usePolicyPathReading')
    expect(readFileSync(join(DIR, 'OxWorkbenchScreen.tsx'), 'utf8')).toContain('useMacroIndicatorFacts')
    expect(source).toContain('useCurveReleaseEvents')
    expect(source).not.toContain('arrowPath')
    expect(source).not.toContain('mi-clock__svg')
    // 工作台钟表只做展示：不加展开图标，也不渲染共享卡自带的日历入口。
    expect(source).not.toContain('IconButton')
    expect(source).not.toContain('Maximize2')
    expect(source).toContain('hideCalendarAction')
    expect(source).toContain('className="clock-panel"')
    // 工作台的全局 reset 与颜色 token 不能压到共享卡内部：压到就会把光字牌、描边、内距改掉。
    // 排除必须包在 :where() 里：裸 :not(复杂选择器) 会把 reset 的特异度抬到 (0,4,0)，压掉全页自己的边距。
    const workbenchCss = readFileSync(join(DIR, 'oxWorkbench.css'), 'utf8')
    expect(workbenchCss).toContain('.ox-workbench :where(:not(.ox-clock-card):not(.ox-clock-card *):not(.ox-ind-card):not(.ox-ind-card *))')
    expect(workbenchCss).toContain('.ox-workbench button:where(:not(.ox-clock-card *):not(.ox-ind-card *))')
    expect(workbenchCss).not.toMatch(/\.ox-workbench\s+\.mi-clock\s*\{/u)
    const clockCss = readFileSync(join(DIR, 'oxWorkbenchClock.css'), 'utf8')
    expect(clockCss).not.toMatch(/\.mi-clock[^{]*\{/u)
  })

  it('三张核心指标卡合并成一张轮播卡，固定在未来 24 小时发布队列左边（三种版式）', () => {
    const source = readFileSync(join(DIR, 'OxWorkbenchIndicatorCards.tsx'), 'utf8')
    expect(source).toContain("from '@capabilities/macro-research/ui'")
    expect(source).toContain('IndicatorCards')
    expect(source).toContain('nearestCardOf')
    expect(source).toContain('groups={[activeGroup]}')
    const css = readFileSync(join(DIR, 'oxWorkbench.css'), 'utf8')
    expect(css).toContain('"stage clock ind   queue ev"')
    expect(css).toContain('"ind   queue queue"')
    expect(css).toContain('.ox-wb-land #indPanel{grid-area:ind}')
    expect(css).toContain('.ox-wb-sq #indPanel{grid-area:ind}')
    expect(css).toContain('.ox-wb-port #indPanel{grid-area:ind}')
    // 关键指标与未来 24 小时队列同排：行高从 344/371 降到 292，不再把两个面板撑出大片空白。
    expect(css).toContain('.ox-wb-land .main{grid-template-rows:292px minmax(0,1fr) 268px}')
    expect(css).toContain('.ox-wb-sq .main{grid-template-rows:292px 334px minmax(0,1fr) 420px}')
    expect(css).toContain('.ox-wb-port .main{grid-template-rows:333px 292px minmax(0,1fr) 412px}')
    // 横屏：队列收窄、事件清单整高单列、日历吃下队列列下方的宽度。
    expect(css).toContain('420px 292px 320px minmax(300px,340px) minmax(0,1fr)')
    expect(css).toContain('"stage cal   cal   cal   ev"')
    expect(css).toContain('.ox-wb-land .ev-detail{\n  grid-template-columns:minmax(0,1fr);')
    expect(css).toContain('"t   reg  nm   pri"')
    expect(css).toContain('"st  note note link"')
    // 未来页永远可翻：没有排期时右箭头不许被禁用（否则永远卡在已发布页）。
    const cardsSource = readFileSync(join(process.cwd(), 'capabilities/macro-research/ui/macro-indicator/IndicatorCards.tsx'), 'utf8')
    expect(cardsSource).not.toContain('disabled={!nextHasContent}')
  })

  it('页签页与 full 抽屉共用内容，事件详情复用产品 CalendarInspector', () => {
    const surface = eventWatchCapabilityManifest.surfaces.find((entry) => entry.id === 'ox-workbench')
    expect(surface).toMatchObject({ kind: 'drawer', primary: true, component: './ui/workbench/OxWorkbenchSurface' })
    const surfaceSource = readFileSync(join(DIR, 'OxWorkbenchSurface.tsx'), 'utf8')
    expect(surfaceSource).toContain('mode="modal"')
    expect(surfaceSource).toContain('size="full"')
    expect(surfaceSource).toContain('OxWorkbenchScreen')
    const drawerSource = readFileSync(join(DIR, 'OxWorkbenchEventDrawer.tsx'), 'utf8')
    expect(drawerSource).toContain('CalendarInspector')
    expect(drawerSource).toContain('MarketCalendarInspector')
    // 不另写关闭/遮罩：这两件事归平台 Drawer 与日历抽屉壳
    expect(drawerSource).not.toContain('edd-')
  })
})
