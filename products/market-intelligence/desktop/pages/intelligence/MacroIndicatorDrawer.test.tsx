// @vitest-environment happy-dom
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'
import { macroIndicatorDrawerSlots } from './macroIndicatorDrawerSlots'
import { MacroIndicatorDrawer } from './MacroIndicatorDrawer'
import { EXPECTATION_BIN_PX } from './ExpectationChart'
import { formatDashboardNotional } from '@capabilities/derivatives/ui'
import { readFileSync } from 'node:fs'
import { productText } from '../../shared/i18n/productText'
import type { MarketCalendarDayNote, MarketCalendarEvent, MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'
import { macroIndicatorDrawerText } from './macroIndicatorDrawerText'
import type { PolicyPathReading } from '../../../service/intelligence/policy-path/policyPathQueryService'
import type { MacroIndicatorCardFact } from '@capabilities/event-watch/browser'

const text = productText['zh-CN'].pages.intelligence.portal.dashboard.policyPath
/**
 * 契约里「有数」那一支：**两条腿必然都在**（架构师 2026-11-26 的判别联合）。
 * 用例按六四拆，只为形状合法；对账不在这里验。
 */
const tierRow = (period: string, notionalUsd: number, scheduledAt = '2026-11-13T08:00:00.000Z') => ({
  period, scheduledAt, state: 'available' as const, notionalUsd,
  btc: { notionalUsd: Math.round(notionalUsd * 0.6) },
  eth: { notionalUsd: notionalUsd - Math.round(notionalUsd * 0.6) }
})
/** 从一句渲染后的时刻里取「时:分」：列表行只有时分，详情还带日期与偏移，比的是同一个时:分。 */
const clockOf = (rendered: string): string | undefined => /\b\d{2}:\d{2}\b/u.exec(rendered)?.[0]

let root: Root | undefined
let host: HTMLDivElement | undefined
const originalRect = Element.prototype.getBoundingClientRect

/**
 * 图的尺寸只认「量到的值」，量不到就不画。happy-dom 没有布局，所以这里把格子与卡片的尺寸喂进去；
 * 需要验「没量到」的用例，把这个桩设为 0。
 */
function stubLayout(width = 490, height = 192): void {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => height })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => height })
  Element.prototype.getBoundingClientRect = () => ({
    x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON: () => ({})
  }) as DOMRect
}

beforeEach(() => stubLayout())

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  document.body.innerHTML = ''
  for (const key of ['clientWidth', 'clientHeight', 'offsetHeight']) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key]
  }
  Element.prototype.getBoundingClientRect = originalRect
})

function Harness({ onOpened }: Readonly<{ onOpened: () => void }>): React.ReactElement {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" onClick={() => { setOpen(true); onOpened() }}>open</button>
    {open ? <MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => setOpen(false)} onRetryPolicy={() => undefined} policyText={text} /> : null}
  </>
}

describe('key-indicator drawer', () => {
  it('mounts as a modal drawer with a mask, and closes when the mask is clicked', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    let opened = 0
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><Harness onOpened={() => { opened += 1 }} /></ShellLanguageProvider>)
    })
    const trigger = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'open')!
    await act(async () => { trigger.click() })
    expect(opened).toBe(1)
    // The drawer is portalled to body: a drawer rendered inside the rail gets clipped by it, and
    // that looks exactly like "the button does nothing".
    // 平台 modal 抽屉：遮罩 + 右侧浮层由 antd 负责，本组件只提供内容。
    const drawer = document.body.querySelector('.ant-drawer')
    expect(drawer).not.toBeNull()
    expect(drawer!.querySelector('.mk-sec')).not.toBeNull()
    const mask = document.body.querySelector('.ant-drawer-mask')
    expect(mask).not.toBeNull()
    // 兜底那条 CSS 的命中条件，逐项钉住（`:has()` 本身由浏览器实现，这里验它的前提）：
    const drawerRoot = document.body.querySelector('.ant-drawer')!
    expect(drawerRoot.classList.contains('drawer--modal')).toBe(true)
    expect(drawerRoot.querySelector('.drawer__panel.mk-drawer')).not.toBeNull()
    // 遮罩必须是 `.ant-drawer` 的直接子元素，`:has(...) > .ant-drawer-mask` 才可能命中。
    expect(drawerRoot.querySelector(':scope > .ant-drawer-mask')).toBe(mask)
    await act(async () => { (mask as HTMLElement).click() })
    expect(document.body.querySelector('.mk-sec')).toBeNull()
  })

  it('draws the real month, switches pages, and re-reads when the refresh button is pressed', async () => {
    const reads: string[] = []
    const readCalendarMonth = async (month: string) => { reads.push(month); return month === '2026-11' ? calendarEvents : [] }
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth })
    const byName = (name: string) => document.body.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement
    const title = () => document.body.querySelector('.mk-minical__h h3')!.textContent
    expect(title()).toContain('2026 年 11 月')
    expect(byName('回到本月').disabled).toBe(true)
    await act(async () => { byName('上一个月').click() })
    expect(title()).toContain('2026 年 10 月')
    expect(byName('回到本月').disabled).toBe(false)
    await act(async () => { byName('回到本月').click() })
    expect(title()).toContain('2026 年 11 月')
    // 刷新是真的再读一次（不是一段假等待）：读入口被第二次调用。
    const before = reads.length
    await act(async () => { byName('刷新市场日历').click() })
    expect(reads.length).toBeGreaterThan(before)
  })

  it('lists three release rows in the cell and marks the rest with a corner badge', async () => {
    // 一天 5 条 → 格子里三条 + 角标「+2」；数据来自那次按月读，不是内建示例。
    // 一二级指标（CPI / 非农 / PCE）才露名字：格子里最多三条，其余进角标。
    const tieredMeasures = ['US.CPI.NSA.YOY', 'US.NONFARM.SA.CHANGE', 'US.CORE_PCE.NSA.YOY', 'US.CPI.NSA.YOY', 'US.NONFARM.SA.CHANGE']
    const busyDay = [1, 2, 3, 4, 5].map((index) => dayEvent(`busy-${index}`, `事件 ${index}`,
      `2026-11-13T${String(9 + index).padStart(2, '0')}:00:00.000Z`, { measureKeys: [tieredMeasures[index - 1]!] }))
    // 格子能放几条由**量到的高度**决定（用户 2026-11-19）：喂一个真实抽屉那么高的网格，
    // 六行均分后每格约 100px → 放得下三条。
    // 480 / 6 行 ≈ 80px 一格：扣掉日期号那一行正好放得下三条。
    stubLayout(490, 480)
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => busyDay })
    const cell = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day'))
      .find(value => value.querySelector('em')?.textContent === '13')!
    expect(cell.querySelectorAll('.mk-mcell__row')).toHaveLength(3)
    const badge = cell.querySelector('.mk-mcell__more')!
    // 角标数的是「没显示出来的条数」，不是「重要条数」——所以是 +2，不是「2 条重要」。
    expect(badge.textContent).toBe('+2')
    expect(badge.getAttribute('aria-label')).toBe('还有 2 条未显示')
    // 角标不排在事件行里：它不再和事件名挤在同一列。
    for (const row of Array.from(cell.querySelectorAll('.mk-mcell__row'))) {
      expect(row.contains(badge)).toBe(false)
    }
  })

  // 用户 2026-11-14：格子里**只写一级、二级**的名字，其余（央行讲话、库存这类未标级的）
  // 全部进角标数字。这条是「名字灌满格子」的反向判据：把 filterVisibleByTier 去掉即红。
  it('shows no names for untiered events and counts every one of them', async () => {
    const untiered = [
      dayEvent('speech-1', '欧洲央行行长拉加德讲话', '2026-11-13T02:00:00.000Z', { eventType: 'central-bank-activity' }),
      dayEvent('speech-2', '美联储理事讲话', '2026-11-13T03:00:00.000Z', { eventType: 'central-bank-activity' }),
      dayEvent('stock-1', '上周EIA原油库存变化', '2026-11-13T04:00:00.000Z', { measureKeys: ['US.EIA.CRUDE.STOCKS'] })
    ]
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => untiered })
    const cell = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day'))
      .find(value => value.querySelector('em')?.textContent === '13')!
    expect(cell.querySelectorAll('.mk-mcell__row')).toHaveLength(0)
    expect(cell.querySelector('.mk-mcell__more')?.textContent).toBe('+3')
  })

  /**
   * 换码过渡期：库里旧的**未季调**行（值空）还在，新的**季调**行要等下一轮采集。
   * 同一期同一发布日两条同时到场时，格子里只能露一条名字——露季调那条（读者在卡上看的就是它），
   * 未季调那条只进右上角数字，不许并列成两条「核心 PCE 年率」。
   *
   * 判据是**两条不同分级**的码走同一套可见性：未季调已降为未分级。谁把它改回一级，这条即红。
   */
  it('shows one core-PCE row when the stale NSA row and the SA row land on the same day', async () => {
    const both = [
      dayEvent('pce-nsa', '核心 PCE 年率（未季调）', '2026-11-13T13:30:00.000Z', { measureKeys: ['US.CORE_PCE.NSA.YOY'] }),
      dayEvent('pce-sa', '核心 PCE 年率（季调）', '2026-11-13T13:30:00.000Z', { measureKeys: ['US.CORE_PCE.SA.YOY'] })
    ]
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => both })
    const cell = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day'))
      .find(value => value.querySelector('em')?.textContent === '13')!
    const rows = Array.from(cell.querySelectorAll('.mk-mcell__row')).map((row) => row.textContent ?? '')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('季调')
    // 未季调那条没丢：它进了角标数字（露出 + 计数 = 当天全部条目）。
    expect(cell.querySelector('.mk-mcell__more')?.textContent).toBe('+1')
  })

  /**
   * 角标是**日期行末尾的一项**（Chief 2026-11-25 改结构）：不再绝对定位，所以两位数的 `+12`
   * 不会压进相邻行首；日期号与角标都不缩，事件行也不因它变矮。
   * 把角标改回绝对定位、或把日期号改成可伸缩，这条即红。
   */
  it('puts the corner badge at the end of the date row, and the date number never shrinks', () => {
    const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')
    const ruleOf = (selector: string): string => {
      const at = styles.indexOf(selector)
      expect(at, selector).toBeGreaterThan(-1)
      return styles.slice(at, styles.indexOf('}', at))
    }
    const more = ruleOf('.mk-mcell__more {')
    expect(more).toContain('margin-left: auto')
    expect(more).toContain('flex: none')
    expect(more).not.toContain('position: absolute')
    const head = ruleOf('.mk-minical__day-head {')
    expect(head).toContain('display: flex')
    expect(head).toContain('min-width: 0')
    expect(ruleOf('.mk-minical__day-head > em {')).toContain('flex: none')
  })

  /**
   * **那天的词不许被截断**（R47 判据 13 / PRD v7：月格里出现「美股休…」这种半截词或省略号即红）。
   *
   * 实测四个词都放得下（最紧的英文 `early close` 还剩 11px），所以 `text-overflow: ellipsis`
   * 既是一句假话、也是唯一会制造半截词的东西：拿掉它，也不许改用 `overflow: hidden` 把它整段切掉。
   * 直接父级（日期行）同样不许裁——那一层裁掉就是同一个后果，只是换了个地方发生。
   * 要恢复省略号，先拿真机量出「词确实放不下」，再回来改判据与这条守卫。
   */
  it('never truncates the holiday word with an ellipsis or a clipping box', () => {
    const styles = readFileSync('products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawer.css', 'utf8')
    const ruleOf = (selector: string): string => {
      const at = styles.indexOf(selector)
      expect(at, selector).toBeGreaterThan(-1)
      return styles.slice(at, styles.indexOf('}', at))
    }
    const word = ruleOf('.mk-mcell__word {')
    // 结构：可以收缩（`min-width: 0`）才能把角标留在行末，但**不靠裁切**表达「放不下」。
    expect(word).toContain('min-width: 0')
    expect(word).toContain('white-space: nowrap')
    expect(word).not.toContain('text-overflow')
    expect(word).not.toContain('overflow')
    // 直接父级也不许裁：换一处裁掉，读者看到的还是半截词。
    expect(ruleOf('.mk-minical__day-head {')).not.toContain('overflow')
  })

  it('defaults to today when today has events, and lists only what explains rate expectations', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents })
    expect(rightColumnTitle()).toContain('2026-11-13')
    expect(rightColumn()!.textContent).toContain('新增就业')
    // 用户 2026-11-14：这一天的事件**全部列出**，不再分核心/其他两层、不折叠——EIA 也在。
    expect(rightColumn()!.textContent).toContain('上周EIA原油库存变化')
    // 右上角只写一个数：第二个数本来就有自己那行可点展开，放进标题行会让读者以为有两处入口。
    expect(rightColumn()!.querySelector('[data-day-summary]')?.textContent).toBe('与利率相关 1 条')
  })

  it('picks the nearest day that has events when today is quiet', async () => {
    // 11-13 没有事件，最近的是 11-14 → 右列应落在 11-14，而不是一个空日子。
    const events = [dayEvent('e-14', '11月消费者信心', '2026-11-14T05:00:00.000Z'), dayEvent('e-06', '10月新增就业', '2026-11-06T13:30:00.000Z')]
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => events })
    expect(rightColumnTitle()).toContain('2026-11-14')
  })

  it('switches the right column to the day the reader clicks and lists every event of it', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents })
    const cell = (day: string) => Array.from(document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day'))
      .find(value => value.querySelector('em')?.textContent === day)!
    await act(async () => { cell('14').click() })
    expect(rightColumnTitle()).toContain('2026-11-14')
    expect(cell('14').getAttribute('aria-pressed')).toBe('true')
    // 事件全部列出；折叠控件不存在（用户 2026-11-14：不许再折叠、不许把事件藏起来）。
    expect(rightColumn()!.textContent).toContain('11月消费者信心')
    expect(rightColumn()!.querySelector('.mk-col-r__more')).toBeNull()
  })

  it('explains why the shown day is not today', async () => {
    // 今天 11-13 没有发布，最近的一天是 11-14。
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [dayEvent('e-14', '11月消费者信心', '2026-11-14T05:00:00.000Z')] })
    const note = document.body.querySelector('.mk-col-r [data-day-not-today]')
    expect(note?.textContent).toBe(macroIndicatorDrawerText['zh-CN'].mkDay.notToday)
    // 读者自己挑的那天不加这句——标题里的日期就是他点的。
    const cell = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day'))
      .find((value) => value.querySelector('em')?.textContent === '20')!
    await act(async () => { cell.click() })
    expect(document.body.querySelector('.mk-col-r [data-day-not-today]')).toBeNull()
  })

  it('draws the right empty sentence for a day without events, never a blank column', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents })
    const cell = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day'))
      .find(value => value.querySelector('em')?.textContent === '20')!
    await act(async () => { cell.click() })
    expect(rightColumnTitle()).toContain('2026-11-20')
    // 当天一条事件都没有 → 「这一天没有已收录的事件」，不是「没有影响利率预期的」——两句不能共用。
    expect(rightColumn()!.textContent).toContain(productText['zh-CN'].pages.intelligence.portal.calendar.unifiedDay.empty)
    // 核心为 0 时右上角留白，不写「0 条」。
    expect(rightColumn()!.querySelector('[data-day-summary]')).toBeNull()
    expect(document.body.querySelectorAll('.mk-col-r [data-calendar-row]')).toHaveLength(0)
  })

  /**
   * 用户 2026-11-13：日期详情只以抽屉形态出现，「跳到日历页看某一天」的入口一律不许有。
   * 所以在详情抽屉被复用之前，右列的行**不是控件**——不是画成按钮再写死空函数。
   */
  // 用户 2026-11-14：点右列一条事件，要像经济日历页那样**左侧弹出详情抽屉**。
  // 复用同一个 `CalendarInspector`（平台上按 Esc/× 关）与同一份 `MarketCalendarInspector` 正文，
  // 不在抽屉里另画一套详情。
  it('opens the shared detail drawer when a day row is clicked', async () => {
    // 一二级指标才露名字（上一条用例的规则），所以这里用一条 CPI 年率来点。
    const tiered = [dayEvent('e-cpi', '10月消费者物价指数(年率)', '2026-11-13T13:30:00.000Z', { measureKeys: ['US.CPI.NSA.YOY'] })]
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => tiered })
    const row = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.mk-col-r button[data-calendar-row]'))
      .find(candidate => (candidate.getAttribute('aria-label') ?? '').includes('消费者物价指数'))!
    expect(row, 'a day row is the click target').not.toBeNull()
    await act(async () => row.click())
    const detail = document.body.querySelector('[data-calendar-detail-container]')
    expect(detail, 'the detail drawer is reused, not re-drawn').not.toBeNull()
    // 正文是这条事件本身（标题出现在详情里，而不是一个空壳抽屉）。
    expect(detail!.textContent).toContain('10月消费者物价指数(年率)')
  })

  /**
   * 一次 Esc 只关**详情这一层**，主抽屉还开着（架构师 `3f7b70329` 交接项）。
   *
   * 两层都是平台抽屉（`modal`），Esc 若一起关掉两层，读者点错一下就退回看板；
   * 判据用结构性的：关之前两只 `.drawer--modal`，关之后只剩一只，且剩下的那只里还有迷你月历。
   */
  it('closes only the detail layer on Escape, leaving the indicator drawer open', async () => {
    const tiered = [dayEvent('e-cpi', '10月消费者物价指数(年率)', '2026-11-13T13:30:00.000Z', { measureKeys: ['US.CPI.NSA.YOY'] })]
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => tiered })
    const row = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.mk-col-r button[data-calendar-row]'))
      .find(candidate => (candidate.getAttribute('aria-label') ?? '').includes('消费者物价指数'))!
    await act(async () => row.click())
    expect(document.body.querySelector('[data-calendar-detail-container]')).not.toBeNull()
    expect(document.body.querySelectorAll('.drawer--modal')).toHaveLength(2)
    // Esc 打在详情那只面板上（antd 把面板 portal 到 body；rc-drawer 读 `event.keyCode`，
    // 不是 `key`——两个都带上，否则事件到了也不关）。
    const layers = document.body.querySelectorAll<HTMLElement>('.ant-drawer-content')
    const panel = layers[layers.length - 1] as HTMLElement
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    Object.defineProperty(escape, 'keyCode', { value: 27 })
    Object.defineProperty(escape, 'which', { value: 27 })
    await act(async () => panel.dispatchEvent(escape))
    expect(document.body.querySelector('[data-calendar-detail-container]'), '详情这一层要关掉').toBeNull()
    const remaining = document.body.querySelectorAll('.drawer--modal')
    expect(remaining, '主抽屉不许跟着关').toHaveLength(1)
    expect(remaining[0]!.querySelector('.mk-minical'), '剩下的是指标抽屉').not.toBeNull()
  })

  /**
   * 用户 2026-11-26 改口：详情抽屉外要遮罩，而且**背后的指标抽屉不许再能被点**。
   *
   * 判据是结构性的：详情那只抽屉的根节点排在指标抽屉之后（同为 antd 默认层级，后插入的在上），
   * 且遮罩在它自己的根节点里——遮罩盖的是整窗，不是只盖住右半列。
   */
  it('covers the indicator drawer with the mask of the detail drawer', async () => {
    const tiered = [dayEvent('e-cpi', '10月消费者物价指数(年率)', '2026-11-13T13:30:00.000Z', { measureKeys: ['US.CPI.NSA.YOY'] })]
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => tiered })
    const row = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.mk-col-r button[data-calendar-row]'))
      .find(candidate => (candidate.getAttribute('aria-label') ?? '').includes('消费者物价指数'))!
    await act(async () => row.click())

    const roots = [...document.body.querySelectorAll<HTMLElement>('.ant-drawer')]
    const detailRoot = roots.find(root => root.querySelector('[data-calendar-detail-container]') !== null)
    const indicatorRoot = roots.find(root => root !== detailRoot && root.querySelector('.mk-drawer__body') !== null)
    expect(detailRoot, 'the detail layer is mounted').toBeDefined()
    expect(indicatorRoot, 'the indicator drawer is mounted').toBeDefined()
    // 后插入的在上：同一层级下 DOM 顺序就是绘制顺序，所以遮罩能盖住背后那只抽屉。
    expect(roots.indexOf(detailRoot!)).toBeGreaterThan(roots.indexOf(indicatorRoot!))
    // 遮罩在详情自己那只根节点里，且盖的是整窗（antd 的 `.ant-drawer` 根是 fixed inset:0）。
    const mask = detailRoot!.querySelector('.ant-drawer-mask')
    expect(mask).not.toBeNull()
    // 边也没被顺带换掉：详情仍在左缘（`modal` 与 `left` 是两根轴，`3f7b70329`）。
    expect(detailRoot!.classList.contains('drawer--left')).toBe(true)
    expect(detailRoot!.classList.contains('drawer--right')).toBe(false)
    expect(indicatorRoot!.querySelector('.ant-drawer-mask')).not.toBeNull()
    // 点遮罩会关：详情那一层的遮罩可点，背后那只抽屉此刻没有可点的机会。
    expect(detailRoot!.classList.contains('drawer--modal')).toBe(true)
  })

  it('shows the error state with a retry when the month cannot be read, and no rows at all', async () => {
    let calls = 0
    const readCalendarMonth = async () => { calls += 1; return null }
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth })
    expect(document.body.querySelector('.mk-col-r .state-view')).not.toBeNull()
    expect(document.body.querySelectorAll('.mk-col-r .mi-economic-calendar__event')).toHaveLength(0)
    const retry = document.body.querySelector('.mk-col-r .state-view button') as HTMLButtonElement | null
    expect(retry).not.toBeNull()
    const before = calls
    await act(async () => { retry!.click() })
    expect(calls).toBeGreaterThan(before)
  })

  it('says 暂无日程数据 in a month with no releases', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [] })
    expect(document.body.querySelector('.mk-minical__nodata')?.textContent).toBe('暂无日程数据')
  })

  /**
   * 期权月度到期（R46 §5/§6）：四态**照常出这一行**，三个「没有数字」的词不许互换；
   * `available` 才出两腿金额与占比，合计不在这里（那是卡片的）。
   * 数据只读月页那一次读（`releases.optionsExpiry`），不第二次查库。
   */
  const expiry = (overrides: Record<string, unknown>): readonly MarketCalendarOptionsExpiry[] =>
    [{ day: '2026-11-13', ...overrides } as never]

  /**
   * 标准表里到期那一行（08:00Z）。数字位挂在**这一条事件**上：抽屉先在当天的事件里找到它，
   * 再用它自己的 UTC 日去取条目——西半球读者在本地 12-24 看到的就是 12-25T08:00Z 这一条。
   */
  const expiryEventRow = (day = '2026-11-13'): MarketCalendarEvent => ({
    ...dayEvent(`evt.options-expiry:${day}`, 'BTC/ETH 期权月度到期', `${day}T08:00:00.000Z`,
      { eventType: 'financial-event' }),
    eventNameKey: 'evt.options-expiry', countryCode: 'GLB'
  })

  /**
   * 期权到期是**自己一类**（用户 2026-11-26 真机原话：别把它插进「高重要性事件」里，
   * 「下面就是期权到期列表」）。判据只有两处：到期那一行**不在** `high-events` 组里、
   * 在 `expiry` 组里；而这一组排在最上面（一级指标之前）。
   */
  it('keeps the options-expiry row in its own top group, out of the high-importance one', async () => {
    await renderDrawer({
      now: '2026-11-27T10:00:00.000Z',
      readCalendarMonth: async () => [
        dayEvent('evt-fr-cpi', '法国 11 月 CPI 年率', '2026-11-27T07:45:00.000Z', { measureKeys: ['FR.CPI.NSA.YOY'] }),
        dayEvent('evt-de-unemp', '德国 11 月失业率', '2026-11-27T08:55:00.000Z', { measureKeys: ['DE.UNEMPLOYMENT.SA.RATE'] }),
        expiryEventRow('2026-11-27')
      ],
      optionsExpiry: expiry({ day: '2026-11-27', state: 'not-collected' })
    })
    const groups = [...document.body.querySelectorAll('[data-calendar-group]')]
    const high = document.body.querySelector('[data-calendar-group="high-events"]')
    // 另外两条照旧在高重要性里，说明这一组本身还在。
    expect(high?.textContent ?? '').toContain('法国 11 月 CPI 年率')
    expect(high?.textContent ?? '').not.toContain('期权月度到期')
    const expiryGroup = document.body.querySelector('[data-calendar-group="options-expiry"]')
    expect(expiryGroup?.textContent).toContain('期权月度到期')
    // 组标题与其它组同格式：`期权到期 · 1 条`。
    expect(expiryGroup?.querySelector('[data-calendar-group-title]')?.textContent
      ?? expiryGroup?.textContent ?? '').toContain('期权到期 · 1 条')
    // 排在最上面：它是这一列的第一组。
    expect(groups[0]?.getAttribute('data-calendar-group')).toBe('options-expiry')
  })

  it('draws both legs and their call/put split, and never the card total', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 1_200_000_000, callShare: 0.5234, putShare: 0.4766 },
        eth: { notionalUsd: 300_000_000, callShare: 0.4, putShare: 0.6 },
        totalNotionalUsd: 1_500_000_000
      })
    })
    const row = await openExpiryDetail()
    expect(row?.getAttribute('data-day-expiry')).toBe('available')
    expect(row?.textContent).toContain('Deribit 当日合计')
    expect(row?.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('$1.20B')
    expect(row?.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('看涨 52% · 看跌 48%')
    expect(row?.querySelector('[data-expiry-leg="ETH"]')?.textContent).toContain('$300M')
    // 合计不画：`$1.50B` 一个字都不许出现在这一屏（那是卡片合计的）。
    expect(document.body.textContent).not.toContain('$1.50B')
    // ⓘ 里是快照时刻（UTC，带时区标识）与单所口径。
    const info = [...row!.querySelectorAll('button')]
    expect(info).toHaveLength(1)
    await act(async () => info[0]!.click())
    expect(document.body.textContent).toContain('GMT')
    expect(document.body.textContent).toContain('单所口径')
  })

  it('says 未接入 when the source was never connected — not the other two words', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({ state: 'not-collected' }) })
    const row = await openExpiryDetail()
    expect(row?.textContent).toContain('未接入')
    expect(row?.textContent).not.toContain('暂时读不到')
    expect(row?.textContent).not.toContain('未提供')
  })

  it('says 暂时读不到 when the source is connected but this read failed', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({ state: 'unreadable' }) })
    const row = await openExpiryDetail()
    expect(row?.textContent).toContain('暂时读不到')
    expect(row?.textContent).not.toContain('未接入')
    expect(row?.textContent).not.toContain('未提供')
  })

  /**
   * 非 `available` 时逐腿说清（Chief 2026-11-25）：**有几条腿出几条**（有数那条出金额、缺的那条不出），
   * 状态词在腿之后说一次；合计始终不出。
   */
  it('prints the leg it has, then the block’s word once', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'unreadable', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 1_200_000_000, callShare: 0.5, putShare: 0.5 }
      }) })
    const row = await openExpiryDetail()
    expect(row?.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('$1.20B')
    expect(row?.querySelector('[data-expiry-leg="ETH"]')).toBeNull()
    expect((row?.textContent ?? '').split('暂时读不到').length).toBe(2)
    expect(row?.textContent).not.toContain('$0')
  })

  /**
   * 覆盖范围在详情只出现**一次**（Chief 2026-11-25）：由规模标签指名交易所，旁边不再并排一个
   * 「仅 Deribit」——两处都写会让同一只抽屉里交易所名出现两遍。四个状态都要说清
   * 这个规模只算一家，读不到的时候更需要。
   */
  it('states the single-venue scope once on the row, in every state', async () => {
    const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
    for (const state of ['available', 'not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
        optionsExpiry: expiry({ state }) })
      const block = await openExpiryDetail()
      const label = block?.querySelector('[data-day-expiry-label]')
      expect(label?.textContent, state).toBe(calendarText.optionsExpiry.sizeLabel)
      // 交易所名必须留在**可见那一行**（Chief 2026-11-26：规模只算一家，读者得看得见），
      // 且一个词同时说范围与口径——不并排第二个来源位。
      expect(label?.textContent, state).toContain('Deribit')
      expect((block?.textContent ?? '').split('Deribit').length - 1, state).toBe(1)
      // 同一块里不许再有一个来源位。
      expect(document.body.querySelector('[data-day-expiry-venue]'), state).toBeNull()
    }
  })

  /**
   * 三档小表（PRD §2⑧，Chief 2026-11-26 定稿）：在数字块**下面**、一行一档、行序 月 → 周 → 日，
   * 只有档位名与这一档的规模——不加表头、不算百分比、不摆合计。合计仍是上面那一个数。
   */
  it('draws one row per expiry tier under the number block, month → week → day, and never a second total', async () => {
    const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 6_000_000_000 }, eth: { notionalUsd: 1_600_000_000 }, totalNotionalUsd: 7_600_000_000,
        // 故意打乱：行序由档位定，不由源给的顺序定。
        series: [
          tierRow('day', 100_000_000), tierRow('month', 6_500_000_000), tierRow('week', 1_000_000_000)
        ]
      })
    })
    const block = await openExpiryDetail()
    const rows = [...(block?.querySelectorAll('[data-expiry-tier]') ?? [])]
    expect(rows.map((row) => row.getAttribute('data-expiry-tier'))).toEqual(['monthly', 'weekly', 'daily'])
    expect(rows.map((row) => row.textContent)).toEqual(['月到期 $6.50B', '周到期 $1.00B', '日到期 $100M'])
    // 合计只在数字块里出现一次：小表不许再摆一个数。
    expect(block?.querySelector('[data-day-expiry-label]')?.textContent).toBe(calendarText.optionsExpiry.sizeLabel)
    const table = block?.querySelector('[data-day-expiry-series]')
    expect(table?.textContent ?? '').not.toContain('$7.60B')
    expect(table?.textContent ?? '').not.toContain('看涨')
  })

  /**
   * 只有日/周档的那天（没有月档事件行）也要出组：组的存在条件是「事件行 ∪ 数据行」，
   * 拿「有没有事件」当条件会把「有到期」画成「没有到期」。
   *
   * 这两行**可点**（用户 2026-11-26：「也不给我点」）：点开是**这一档自己的**号码，
   * 不是整天合计。档位行仍不是事件——不进选中态、不进时间轴。
   */
  it('lists the day and week rows even without a monthly event row, and one opens its own numbers', async () => {
    const at = '2026-11-13T08:00:00.000Z'
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z',
      readCalendarMonth: async () => [dayEvent('evt-us-cpi', '美国 11 月 CPI 年率', '2026-11-13T13:30:00.000Z',
        { measureKeys: ['US.CPI.NSA.YOY'] })],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 6_600_000_000 }, eth: { notionalUsd: 1_000_000_000 }, totalNotionalUsd: 7_600_000_000,
        // 每档按币种拆开：点开某档时读者要看的就是这两条腿。
        series: [
          { period: 'day', scheduledAt: at, state: 'available', notionalUsd: 100_000_000,
            btc: { notionalUsd: 80_000_000, callShare: 0.4, putShare: 0.6 },
            eth: { notionalUsd: 20_000_000, callShare: 0.25, putShare: 0.75 } },
          { period: 'week', scheduledAt: at, state: 'available', notionalUsd: 1_000_000_000,
            btc: { notionalUsd: 900_000_000 }, eth: { notionalUsd: 100_000_000 } }
        ]
      })
    })
    const group = document.body.querySelector('[data-calendar-group="options-expiry"]')
    expect(group, '那天只有日/周档：组仍要出现').not.toBeNull()
    const rows = [...(group?.querySelectorAll<HTMLElement>('[data-calendar-tier]') ?? [])]
    // 行序沿用月 → 周 → 日，这里只留下周、日两档。
    expect(rows.map((row) => row.getAttribute('data-calendar-tier'))).toEqual(['weekly', 'daily'])
    expect(rows.map((row) => row.textContent)).toEqual(['16:00周到期', '16:00日到期'])
    // 可点、键盘可达：真 `<button>`，读屏名带上那一天（可见文字只有时刻与档位名）。
    for (const row of rows) {
      expect(row.tagName).toBe('BUTTON')
      expect(row.getAttribute('type')).toBe('button')
      // Tab 能到（原生按钮在 Tab 序列里）：Enter / Space 激活是浏览器给 `<button>` 的行为，
      // jsdom 不会合成它，所以这里钉「它是真按钮、在 Tab 序列里」，键位本身归真机验收。
      expect(row.tabIndex).toBe(0)
    }
    expect(rows[1]?.getAttribute('aria-label')).toBe('2026-11-13 16:00 日到期')
    // 组标题数的是这一组列出来的行（两条档位行）。
    expect(group?.textContent ?? '').toContain('期权到期 · 2 条')
    // tab 与组标题同一口径：这一天 1 条事件 + 2 条档位行 = 3，不再出现「tab 说 1、列表列 2」。
    const tabs = [...document.body.querySelectorAll('[role="tab"]')]
    expect(tabs[0]?.textContent).toBe(macroIndicatorDrawerText['zh-CN'].mkDay.tabStandard.replace('{count}', '3'))

    // 点开「日到期」：详情里是这一档的数（BTC 与 ETH 各自的规模与看涨看跌），不是整天合计。
    await act(async () => { rows[1]!.click() })
    const detail = document.body.querySelector('[data-expiry-tier-detail="daily"]')
    expect(detail, '档位行点开要有详情').not.toBeNull()
    expect(detail?.textContent ?? '').toContain('日到期')
    expect(detail?.textContent ?? '').toContain('到期时刻')
    expect(detail?.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('$80M')
    expect(detail?.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('看涨 40% · 看跌 60%')
    expect(detail?.querySelector('[data-expiry-leg="ETH"]')?.textContent).toContain('$20M')
    expect(detail?.textContent ?? '').not.toContain('$7.60B')
    // **同一个到期日一个时刻**：详情「到期时刻」里的时分与列表行逐字相同（北京都是 16:00），
    // 不再是「列表 16:00、详情 08:00 GMT」那种自相矛盾。详情多出日期与 GMT+8 是给抽屉用的
    // 日期语境，时分不是第二个写法。
    const rowClock = rows[1]?.querySelector('.mi-economic-calendar__event-time')?.textContent
    expect(rowClock).toBe('16:00')
    expect(clockOf(detail?.querySelector('[data-expiry-tier-at]')?.textContent ?? '')).toBe(rowClock)

    // Esc 只关这一层，焦点回到刚才点的那一行。
    const layers = document.body.querySelectorAll<HTMLElement>('.ant-drawer-content')
    const panel = layers[layers.length - 1] as HTMLElement
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    Object.defineProperty(escape, 'keyCode', { value: 27 })
    Object.defineProperty(escape, 'which', { value: 27 })
    await act(async () => panel.dispatchEvent(escape))
    expect(document.body.querySelector('[data-expiry-tier-detail]'), 'Esc 要关掉档位详情').toBeNull()
    expect(document.activeElement, '焦点要回到被点的那一行').toBe(rows[1])
  })

  /**
   * 档位详情里**合并数常显、腿在下面**，块底给有数那几个币种的外链（界面设计 2026-11-26）：
   * 读者第一眼拿到「这一档多少钱」，再往下才是 BTC / ETH 各多少；要点开交易所页面就从块底走。
   */
  it('shows the tier merged figure above its legs, with the venue links at the bottom', async () => {
    const at = '2026-11-13T08:00:00.000Z'
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 600_000_000 }, eth: { notionalUsd: 100_000_000 }, totalNotionalUsd: 700_000_000,
        series: [tierRow('day', 700_000_000, at)]
      })
    })
    await act(async () => { document.body.querySelector<HTMLElement>('[data-calendar-tier="daily"]')!.click() })
    const detail = document.body.querySelector('[data-expiry-tier-detail="daily"]')!
    // 合并数在腿**上面**：DOM 顺序即阅读顺序。
    const total = detail.querySelector('[data-expiry-tier-total]')
    const legs = detail.querySelector('[data-expiry-tier-legs]')
    expect(total?.textContent).toBe('$700M')
    expect(total!.compareDocumentPosition(legs!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect([...legs!.querySelectorAll('[data-expiry-leg]')].map((leg) => leg.getAttribute('data-expiry-leg')))
      .toEqual(['BTC', 'ETH'])
    // 块底外链：标签是「查看期权页」，两条腿各一个链接，指向该币种的期权页。
    const venues = detail.querySelector('[data-expiry-venues]')
    expect(venues?.querySelector('[data-expiry-venues-label]')?.textContent)
      .toBe(productText['zh-CN'].pages.intelligence.portal.calendar.optionsExpiry.venueOpen)
    expect([...venues!.querySelectorAll<HTMLAnchorElement>('[data-expiry-venue-link]')].map((link) => link.textContent))
      .toEqual(['BTC', 'ETH'])
    expect(venues!.querySelector<HTMLAnchorElement>('[data-expiry-venue-link="BTC"]')?.href)
      .toBe('https://www.deribit.com/options/BTC')
  })

  /**
   * 缺标的价那一档：**这一档**没有合并数、没有腿，只说那个词（不补 0）。
   *
   * 但块底的外链**不是按「这一档有数」出**，是按**那天这个币种有数**出（Chief 2026-11-26）：
   * 这一天 BTC 有数、ETH 缺价，档位详情里就看得到 BTC 的入口——否则读者在这一层会以为
   * 那天两个币种都没有数据，而当日那一块里 BTC 明明有数。
   */
  it('shows only the word on a missing-price tier, and still links the currency that has a figure that day', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      optionsExpiry: expiry({
        state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 600_000_000 },
        series: [{ period: 'day', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'missing-underlying-price' }]
      })
    })
    await act(async () => { document.body.querySelector<HTMLElement>('[data-calendar-tier="daily"]')!.click() })
    const detail = document.body.querySelector('[data-expiry-tier-detail="daily"]')!
    expect(detail.querySelector('[data-expiry-tier-total]')).toBeNull()
    expect(detail.querySelector('[data-expiry-tier-legs]')).toBeNull()
    expect(detail.querySelector('[data-expiry-tier-word]')?.textContent)
      .toBe(productText['zh-CN'].pages.intelligence.portal.calendar.optionsExpiry.notProvided)
    const venues = detail.querySelector('[data-expiry-venues]')
    expect(venues, '那天 BTC 有数：档位详情里要有 BTC 的入口').not.toBeNull()
    expect(venues?.querySelector('[data-expiry-venues-label]')?.textContent)
      .toBe(productText['zh-CN'].pages.intelligence.portal.calendar.optionsExpiry.venueOpen)
    expect([...venues!.querySelectorAll('[data-expiry-venue-link]')].map((link) => link.textContent))
      .toEqual(['BTC'])
  })

  /**
   * 判据 22 补到**档位抽屉**（Chief 2026-11-26）：同一个详情里交易所名只出现**一次**。
   *
   * 今天由头部标题 `{tier} · {venue}` 承担，正文与 ⓘ 说范围时**不重复**交易所名（那句只说不含
   * 哪些平台）。月档事件那一块早有用例（`:503`），档位这一层没有——改坏了没人拦，所以补这一条。
   */
  it('names the venue once in the tier drawer: in its title, never again in the body', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 600_000_000 }, eth: { notionalUsd: 100_000_000 }, totalNotionalUsd: 700_000_000,
        series: [tierRow('day', 700_000_000)]
      })
    })
    await act(async () => { document.body.querySelector<HTMLElement>('[data-calendar-tier="daily"]')!.click() })
    const layers = document.body.querySelectorAll<HTMLElement>('.ant-drawer-content')
    // 最上面那一层就是档位详情自己（点另一条只换内容，不叠第二层）。
    const panel = layers[layers.length - 1] as HTMLElement
    expect(panel.querySelector('[data-expiry-tier-detail="daily"]')).not.toBeNull()
    // 头部标题带着范围；交易所名由它说，正文不许再说一遍。
    expect(panel.textContent ?? '').toContain('日到期 · 仅 Deribit')
    expect((panel.textContent ?? '').split('Deribit').length - 1).toBe(1)
  })

  /**
   * 换时区，列表行与详情**一起变**（用户 2026-11-26：同一件事不许两个时刻）。
   * 纽约读 08:00Z 是 03:00：列表写 03:00，详情也得写 03:00，不是写死 UTC 的 08:00。
   */
  it('renders the tier instant in the reader time zone, same as the list row', async () => {
    const at = '2026-11-13T08:00:00.000Z'
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z',
      timeZone: 'America/New_York',
      readCalendarMonth: async () => [],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 600_000_000 }, eth: { notionalUsd: 100_000_000 }, totalNotionalUsd: 700_000_000,
        series: [{ period: 'day', scheduledAt: at, state: 'available', notionalUsd: 700_000_000,
          btc: { notionalUsd: 600_000_000 }, eth: { notionalUsd: 100_000_000 } }]
      })
    })
    const row = document.body.querySelector<HTMLElement>('[data-calendar-tier="daily"]')!
    const rowClock = row.querySelector('.mi-economic-calendar__event-time')?.textContent
    expect(rowClock).toBe('03:00')
    await act(async () => { row.click() })
    const detail = document.body.querySelector('[data-expiry-tier-detail="daily"]')
    expect(clockOf(detail?.querySelector('[data-expiry-tier-at]')?.textContent ?? '')).toBe(rowClock)
    // 快照时刻同样按读者时区：11-12T08:00Z 在纽约是 03:00。
    expect(detail?.textContent ?? '').toContain('03:00')
    expect(detail?.textContent ?? '').not.toContain('08:00 GMT')
  })

  /**
   * **只有日/周档的那一天，tab 与列表说的是同一个数**（界面设计 2026-11-26）。
   *
   * 11-28 那种日子：列表里列着「期权到期 · 1 条」，而 tab 原先只数事件，于是同屏写着
   * 「标准表 (0)」——两句互相打架，读者只会以为其中一个错了。
   */
  it('counts the tier rows on the tab, so a day with only tier rows is not "标准表 (0)"', async () => {
    const at = '2026-11-13T08:00:00.000Z'
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z',
      // 这一天没有观测事件，只有日档到期。
      readCalendarMonth: async () => [],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 600_000_000 }, eth: { notionalUsd: 100_000_000 }, totalNotionalUsd: 700_000_000,
        series: [tierRow('day', 700_000_000)]
      })
    })
    const group = document.body.querySelector('[data-calendar-group="options-expiry"]')
    expect(group?.textContent ?? '').toContain('期权到期 · 1 条')
    const tabs = [...document.body.querySelectorAll('[role="tab"]')]
    expect(tabs[0]?.textContent).toBe(macroIndicatorDrawerText['zh-CN'].mkDay.tabStandard.replace('{count}', '1'))
  })

  /**
   * **月/季只在事件行**（Chief 2026-11-26）：同一档不许两边各出现一次。当天有月档事件时，
   * 组里只有一条可点的事件行，日/周各一条档位行；`monthly` / `quarterly` 的档位行一条都不该有。
   */
  it('keeps the month and quarter tiers on the event row only, never as a second tier row', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 6_600_000_000 }, eth: { notionalUsd: 1_000_000_000 }, totalNotionalUsd: 7_600_000_000,
        series: [
          tierRow('day', 100_000_000), tierRow('month', 6_500_000_000), tierRow('week', 1_000_000_000)
        ]
      })
    })
    const group = document.body.querySelector('[data-calendar-group="options-expiry"]')
    expect(group?.querySelectorAll('[data-calendar-tier]')).toHaveLength(2)
    expect(group?.querySelector('[data-calendar-tier="monthly"]')).toBeNull()
    expect(group?.querySelector('[data-calendar-tier="quarterly"]')).toBeNull()
    // 可点的只有那条月档事件行。
    expect(group?.querySelectorAll('button[data-market-event]')).toHaveLength(1)
    expect(group?.textContent ?? '').toContain('期权到期 · 3 条')
  })

  /**
   * 月档事件详情那一块**同样**在块底给外链（同一天两个地方两种排法，读者只会以为其中一个错了）。
   */
  it('puts the same venue links at the bottom of the month expiry block', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 6_000_000_000 }, eth: { notionalUsd: 1_600_000_000 }, totalNotionalUsd: 7_600_000_000
      })
    })
    const block = await openExpiryDetail()
    const venues = block?.querySelector('[data-expiry-venues]')
    expect(venues?.querySelector('[data-expiry-venues-label]')?.textContent)
      .toBe(productText['zh-CN'].pages.intelligence.portal.calendar.optionsExpiry.venueOpen)
    expect([...venues?.querySelectorAll('[data-expiry-venue-link]') ?? []].map((link) => link.textContent))
      .toEqual(['BTC', 'ETH'])
  })

  it('puts the same word on a tier that has no underlying price as on the total', async () => {
    const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 6_500_000_000 },
        series: [
          tierRow('month', 6_500_000_000),
          { period: 'week', scheduledAt: '2026-11-13T08:00:00.000Z', state: 'missing-underlying-price' }
        ]
      })
    })
    const block = await openExpiryDetail()
    const week = block?.querySelector('[data-expiry-tier="weekly"]')
    expect(week?.textContent).toBe(`周到期 ${calendarText.optionsExpiry.notProvided}`)
    // 缺价那一档没有数字；合计位也在这个词上，不冒出少算后的数。
    expect(week?.textContent ?? '').not.toMatch(/\$/)
    expect(block?.textContent ?? '').not.toContain('$0')
    expect((block?.textContent ?? '').split(calendarText.optionsExpiry.notProvided).length - 1).toBeGreaterThanOrEqual(2)
  })

  it('says 未提供 in place of the leg that has no underlying price, and only there', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({ state: 'missing-underlying-price', snapshotAt: '2026-11-12T08:00:00.000Z', btc: { notionalUsd: 1_200_000_000 } }) })
    const row = await openExpiryDetail()
    expect(row?.textContent).toContain('未提供')
    expect(row?.textContent).not.toContain('未接入')
    expect(row?.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('$1.20B')
    // 缺价是**按资产**成立的事实：词压在缺的那条腿上，读者才知道缺的是哪一条。
    expect(row?.querySelector('[data-expiry-leg="ETH"]')?.textContent).toContain('未提供')
    // 同一个词一行只说一次：行尾不再重复。
    expect(row?.querySelector('[data-day-expiry-word]')).toBeNull()
    expect(row?.textContent).not.toContain('$0')
  })

  /**
   * 期权到期这一行的**时刻**（PRD §1：交易所定在 08:00 UTC）：读者看到的是自己时区的
   * 16:00（Shanghai）或 03:00（New York，EST）。换算是通用格式化器的事，但「这一行真的走了它」
   * 以前没人守——这一行一旦被改成日期、写死钟点或按 UTC 印，通用用例照样绿。
   */
  it('puts the options expiry row at 16:00 in Shanghai and 03:00 in New York, from the same 08:00 UTC', async () => {
    for (const [timeZone, expected] of [['Asia/Shanghai', '16:00'], ['America/New_York', '03:00']] as const) {
      await renderDrawer({ now: '2026-11-13T10:00:00.000Z', timeZone,
        readCalendarMonth: async () => [expiryEventRow()] })
      const row = [...document.body.querySelectorAll('[data-calendar-row]')]
        .find(candidate => candidate.textContent?.includes('BTC/ETH 期权月度到期'))
      expect(row, `${timeZone}：到期行应在当日列表里`).not.toBeUndefined()
      expect(row!.querySelector('.mi-economic-calendar__event-time')?.textContent, timeZone).toBe(expected)
      await act(async () => root?.unmount())
      root = undefined
      document.body.replaceChildren()
    }
  })

  /**
   * 日键（架构师 2026-11-25 阻断）：条目的 `day` 是**UTC 日**（08:00Z），抽屉的 `selectedDay` 是
   * **读者时区**的日。`America/Anchorage`（UTC−9）下 2026-12-25T08:00Z 是本地 12-24 23:00——
   * 抽屉在 12-24 列着这条事件；拿本地日去比 UTC 日，数字位整条消失，而卡片（按 UTC 日取）还显示着。
   *
   * 验收：本地 12-24 打开抽屉，数字位在，两腿就是卡片那位合计所由的同一份快照。
   */
  it('finds the expiry by the event’s own UTC day, so a western reader still sees the numbers', async () => {
    const entry = {
      day: '2026-12-25', state: 'available' as const, snapshotAt: '2026-12-24T00:00:00.000Z',
      btc: { notionalUsd: 800_000_000 }, eth: { notionalUsd: 400_000_000 }, totalNotionalUsd: 1_200_000_000
    }
    // 2026-12-24T20:00Z 在安克雷奇是 12-24 11:00：抽屉选中的是**本地** 12-24。
    await renderDrawer({
      now: '2026-12-24T20:00:00.000Z', timeZone: 'America/Anchorage',
      readCalendarMonth: async () => [expiryEventRow('2026-12-25')],
      optionsExpiry: [entry as never]
    })
    const row = await openExpiryDetail()
    expect(row, '本地 12-24 打开抽屉，数字位必须在').not.toBeNull()
    expect(row?.getAttribute('data-day-expiry')).toBe('available')
    const legs = [...(row?.querySelectorAll('[data-expiry-leg]') ?? [])].map(leg => leg.textContent ?? '')
    // 两腿 = 卡片合计所由的同一份快照：卡片印 `totalNotionalUsd`，抽屉印它的两条腿。
    expect(legs.join(' ')).toContain(formatDashboardNotional(entry.btc.notionalUsd))
    expect(legs.join(' ')).toContain(formatDashboardNotional(entry.eth.notionalUsd))
    expect(formatDashboardNotional(entry.totalNotionalUsd)).not.toBe(formatDashboardNotional(entry.btc.notionalUsd))
    // 合计不在这里（卡片才画）。
    expect(row?.textContent).not.toContain(formatDashboardNotional(entry.totalNotionalUsd))
  })

  /**
   * 正文只留那一行数字（用户 2026-11-26 看真机后定）：范围句与历史说明**不许**再压在数字上方，
   * 它们进行尾那颗 ⓘ。
   *
   * 一条钉三件事：① 打开抽屉时这两句一个字都不在屏幕上；② 点开 ⓘ 后两句都在，且顺序是
   * 范围 → 历史（第一行是主题，粗体）；③ 它们不承担趋势口径（不出现「趋势／较上次／分位／高位」）。
   */
  it('keeps the two explainer sentences out of the visible line and inside the help', async () => {
    const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
    const scope = calendarText.optionsExpiry.scopeSentence
    const history = calendarText.optionsExpiry.historyNote
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 1_200_000_000 }, eth: { notionalUsd: 300_000_000 }, totalNotionalUsd: 1_500_000_000
      }) })
    // ① 未点开时正文里没有它们，也没有旧的正文节点。
    expect(document.body.textContent).not.toContain(scope)
    expect(document.body.textContent).not.toContain(history)
    expect(document.body.querySelector('[data-day-expiry-scope]')).toBeNull()
    expect(document.body.querySelector('[data-day-expiry-history]')).toBeNull()
    // 这一行只剩标签与两腿。
    const row = await openExpiryDetail()
    expect(row?.textContent).toContain('Deribit 当日合计')
    expect(row?.textContent).toContain('$1.20B')
    // ③ 不承担趋势口径。
    expect(document.body.textContent).not.toMatch(/趋势|较上次|分位|高位/u)
    // ② 点开 ⓘ：两句都在，顺序固定（范围在前、历史在后），各只出现一次。
    const info = [...document.body.querySelectorAll<HTMLElement>('[data-day-expiry] button')]
    await act(async () => info[0]?.click())
    const help = document.body.querySelector<HTMLElement>('[data-popover-content]')
    const helpText = help?.textContent ?? ''
    expect(helpText).toContain(scope)
    expect(helpText).toContain(history)
    expect(helpText.indexOf(scope)).toBeLessThan(helpText.indexOf(history))
    expect(document.body.textContent?.split(scope).length).toBe(2)
    expect(document.body.textContent?.split(history).length).toBe(2)
  })

  /**
   * 详情那一块**从标签开始**（用户 2026-11-26 定）：上面不再有两行说明句。
   * 四个状态都这样——读不到的时候也不先说一段话，词就在标签后面。
   */
  it('starts the expiry block with the label, with no explainer paragraph above it', async () => {
    const calendarText = productText['zh-CN'].pages.intelligence.portal.calendar
    for (const entry of ['available', 'not-collected', 'unreadable', 'missing-underlying-price'] as const) {
      await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
        optionsExpiry: expiry({ state: entry }) })
      const row = await openExpiryDetail()
      expect(row?.firstElementChild?.hasAttribute('data-day-expiry-label'), entry).toBe(true)
      // 正文里没有说明句：它们只在浮层里（未点开时不在 DOM 上）。
      expect(document.body.textContent, entry).not.toContain(calendarText.optionsExpiry.scopeSentence)
      expect(document.body.textContent, entry).not.toContain(calendarText.optionsExpiry.historyNote)
    }
  })

  /**
   * **名义规模只在详情里**（用户 2026-11-26 真机：「这句话，是不是详情里的东西？干嘛给我放列表上？」）：
   * 当日列表那一行只留时刻 + 标题，金额、占比、ⓘ 全撤；点开事件详情才看到这一块。
   * 「同一天只许一行」因此仍然成立——列表一行，数字只在详情。
   */
  /**
   * **详情打开时主抽屉不许被推开**（Chief 2026-11-26）。
   *
   * 机制（rc-drawer）：被推的距离取的是**被推那只抽屉自己**的 `pushDistance`——子抽屉打开时会
   * 通知父抽屉「push」，父抽屉按**自己的** `push` 值平移。所以这条判据钉的是外层抽屉：它的
   * `push={false}` 一旦被拿掉，详情一开主抽屉就会 `translateX(-180px)`（实测矩阵：外层默认 +
   * 内层默认 → -180px；外层 false → 不推；内层 false + 外层默认 → 仍然 -180px）。
   */
  it('does not shift the indicator drawer when the event detail opens', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({ state: 'not-collected' }) })
    const row = document.body.querySelector<HTMLElement>('button[data-market-event]')
    await act(async () => { row?.click() })
    await act(async () => { await Promise.resolve() })
    // 详情确实开了。
    expect(document.body.querySelector('[data-day-expiry]')).not.toBeNull()
    const shifted = [...document.body.querySelectorAll<HTMLElement>('.ant-drawer-content-wrapper')]
      .filter((wrapper) => /translate[XY]?\(/.test(wrapper.getAttribute('style') ?? ''))
    expect(shifted).toHaveLength(0)
  })

  it('keeps the notional out of the day list and shows it in the event detail', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: expiry({
        state: 'available', snapshotAt: '2026-11-12T08:00:00.000Z',
        btc: { notionalUsd: 1_200_000_000, callShare: 0.5, putShare: 0.5 },
        eth: { notionalUsd: 300_000_000, callShare: 0.4, putShare: 0.6 },
        totalNotionalUsd: 1_500_000_000
      }) })
    const column = document.body.querySelector('.mk-col-r') as HTMLElement
    const listRow = [...column.querySelectorAll('[data-calendar-row]')]
      .find(candidate => candidate.textContent?.includes('BTC/ETH 期权月度到期')) as HTMLElement | undefined
    // 列表：事件行还在（时刻 + 标题），但标签、金额、ⓘ 一样都不许有。
    expect(listRow).not.toBeUndefined()
    expect(listRow!.querySelector('[data-day-expiry]')).toBeNull()
    expect(column.querySelector('[data-day-expiry]')).toBeNull()
    expect(column.textContent).not.toContain('Deribit 当日合计')
    expect(column.textContent).not.toContain('$1.20B')
    expect(column.textContent).not.toContain('$300M')
    // 详情：点开这一行，标签与两腿金额才出现。
    await act(async () => listRow!.click())
    const block = await openExpiryDetail()
    expect(block, '详情里必须能看到这一块').not.toBeNull()
    expect(block!.textContent).toContain('Deribit 当日合计')
    expect(block!.querySelector('[data-expiry-leg="BTC"]')?.textContent).toContain('$1.20B')
    expect(block!.querySelector('[data-expiry-leg="ETH"]')?.textContent).toContain('$300M')
  })

  it('draws nothing when the day has no expiry entry at all', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [expiryEventRow()],
      optionsExpiry: [{ day: '2026-11-27', state: 'available' } as never] })
    expect(await openExpiryDetail()).toBeNull()
  })

  it('reads the month once — the expiry row reuses that same result', async () => {
    const readCalendarMonth = vi.fn(async () => [expiryEventRow()])
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth,
      optionsExpiry: expiry({ state: 'not-collected' }) })
    expect(await openExpiryDetail()).not.toBeNull()
    expect(readCalendarMonth).toHaveBeenCalledTimes(1)
  })

  /**
   * 日状态槽（界面结论 §3.4）：按天那一条只在当日列表上方、与「今天有几条事件」无关。
   * 四条判据：休市日出标记且不出空态句；`unreadable` 出读不到且照旧出空态句；
   * `none` 不画；`disabled` 不按天画（那是 mini 日历标题行的视图级一句）。
   */
  it('draws the holiday marker on a holiday with no events, and drops the empty-day sentence', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      dayNotesState: 'available', dayNotes: [{ day: '2026-11-13', closed: { exchange: 'XNYS', dayType: 'full' } }]
    })
    const bar = document.body.querySelector('[data-day-status]')
    expect(bar?.getAttribute('data-day-status')).toBe('marker')
    expect(bar?.textContent).toContain('美股休市 · 加密照常交易')
    // 那天 0 条事件：空态句不传（主句已经说明了这天的缘由）。
    expect(bar?.textContent).not.toContain('当日暂无事件')
    expect(document.body.textContent).not.toContain('当日暂无事件')
    // ⓘ 恰好一颗，里面是交易所那句，「假日」来自闭集词表而不是源里的码。
    const info = [...bar!.querySelectorAll('button')]
    expect(info).toHaveLength(1)
    await act(async () => info[0]!.click())
    expect(document.body.textContent).toContain('纽约证券交易所休市（假日）')
  })

  it('fills the clock the source gave, and invents none when it gave nothing', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      dayNotesState: 'available',
      dayNotes: [{ day: '2026-11-13', earlyClose: { exchange: 'XNYS', closeLocal: '13:00' } }]
    })
    expect(document.body.querySelector('[data-day-status]')?.textContent).toContain('美股半日市 · 13:00 收盘')
    // 主句里不许留占位。
    expect(document.body.querySelector('[data-day-status]')?.textContent).not.toContain('{')
  })

  /**
   * 整年表没拉到：**只说一次**——月格标题行那句（`[data-minical-unreadable]`）接管，当日状态条
   * 不再重复同一句。两处都说，读者会以为是两件事（一个是「整月读不到」、一个是「这天读不到」）。
   * 判据仍在 `calendarDayStatusSlot` 一处：`unavailable` 时按天给 `none`，组件不再自己判一遍。
   */
  it('says the holiday table is unreadable once, at the month level — never per day', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      dayNotesState: 'unavailable' })
    const slot = document.body.querySelectorAll('[data-minical-unreadable]')
    expect(slot).toHaveLength(1)
    expect(slot[0]!.textContent).toContain('休市信息暂时读不到')
    // 整棵树里只出现一次。
    expect((document.body.textContent ?? '').split('休市信息暂时读不到').length - 1).toBe(1)
    // 按天那条不画；日行里也一个字都不带。
    expect(document.body.querySelector('[data-day-status]')).toBeNull()
    for (const cell of document.body.querySelectorAll('button.mk-minical__day')) {
      expect(cell.textContent ?? '').not.toContain('休市信息暂时读不到')
    }
    // 读不到说的是休市表，不解释事件有没有：空态句照旧。
    expect(document.body.textContent).toContain('当日暂无事件')
  })

  it('draws no day bar on a day the table says nothing about', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      dayNotesState: 'available' })
    expect(document.body.querySelector('[data-day-status]')).toBeNull()
  })

  it('draws no day bar when the reader turned the source off', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [],
      dayNotesState: 'disabled', dayNotes: [{ day: '2026-11-13', closed: { exchange: 'XNYS' } }]
    })
    expect(document.body.querySelector('[data-day-status]')).toBeNull()
  })

  /**
   * 源被读者关掉：抽屉标题行**说一句**「休市标记已关闭」，且只有这一处——不按天标
   * （每一天都会命中这个状态，按天铺就是整月噪音）。数据来自月页三态，抽屉不自己判源开关。
   */
  it('tells the reader once that holiday markers are off, and marks no day', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents,
      dayNotesState: 'disabled' })
    expect(document.body.querySelectorAll('[data-minical-markers-off]')).toHaveLength(1)
    expect(document.body.querySelector('[data-minical-markers-off]')?.textContent).toContain('休市标记已关闭')
    const cells = [...document.body.querySelectorAll<HTMLButtonElement>('button.mk-minical__day')]
    expect(cells.length).toBeGreaterThan(20)
    for (const cell of cells) expect(cell.textContent ?? '').not.toContain('休市标记已关闭')
  })

  it('says nothing about holiday markers when the source is on', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents,
      dayNotesState: 'available' })
    expect(document.body.querySelector('[data-minical-markers-off]')).toBeNull()
  })

  it('carries no sample-data markers any more (ratchet)', () => {
    // 这一笔之后抽屉里没有任何示意数据：源码里再出现 MOCK / 示意数据 就是回退。
    for (const path of [
      'capabilities/macro-research/ui/macro-indicator/MacroIndicatorDrawer.tsx',
      'capabilities/event-watch/ui/calendar/MiniReleaseCalendar.tsx',
      'products/market-intelligence/desktop/pages/intelligence/macroIndicatorDrawerText.ts',
      'products/market-intelligence/desktop/pages/intelligence/useCalendarMonthReleases.ts'
    ]) {
      const source = readFileSync(path, 'utf8')
      expect(source).not.toMatch(/\bMOCK\b|mockTag/)
    }
  })

  it('keeps the header to a title, the two approved actions and one close control — no calendar link', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text} /></ShellLanguageProvider>)
    })
    const header = document.body.querySelector('.ant-drawer-header')!
    expect(header.textContent).toContain('关键指标 · 预期变化')
    expect(header.textContent).not.toContain('经济日历')
    // 页头只允许「叫辰龙解读」「发到已启用通道」两颗动作（用户 2026-12-07 定）＋ 关闭：
    // 多出任何第三颗就是又长出了入口。
    const labels = [...header.querySelectorAll('button')].map(button => button.getAttribute('aria-label'))
    expect(labels).toHaveLength(3)
    expect(labels).toContain('叫辰龙解读')
    expect(labels).toContain('发到已启用通道')
    // Chief 的点名判据：页头里的链接数量必须是 0。
    expect(header.querySelectorAll('a')).toHaveLength(0)
    // `.mk-drawer` 必须真的包住正文——样式选择器写错时这条会红。
    expect(document.body.querySelector('.mk-drawer .ant-drawer-body')).not.toBeNull()
  })

  it('reuses the calendar day list, with the real events of the selected day', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents })
    const list = document.body.querySelector('.mk-col-r .mi-calendar-day-list')
    expect(list).not.toBeNull()
    expect(list!.textContent).toContain('新增就业')
    // 分组按**重点**（用户 2026-11-19）：一级指标置顶；其余标了高重要性的自成一組、不折叠。
    expect(list!.textContent).toContain('一级指标 · ')
    expect(list!.textContent).toContain('高重要性事件 · ')
  })

  /**
   * 计数与标题同一行、右对齐；**不许**回到「计数单独一段」——
   * 那样在 300px 的右列里会换行，和下面的分组标题挤在一起（用户报的「字样和内容重叠」）。
   */
  it('keeps the day count on the title row instead of its own paragraph', async () => {
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents })
    const list = document.body.querySelector('.mk-col-r .mi-calendar-day-list')!
    const head = list.querySelector(':scope > .mi-calendar-day-list__head')
    expect(head).not.toBeNull()
    expect(head!.querySelector('h2')).not.toBeNull()
    expect(head!.querySelector('[data-day-summary]')).not.toBeNull()
    expect(list.querySelector(':scope > [data-day-summary]')).toBeNull()
  })

  /**
   * 结构守卫（CSS 层）：标题先让位、计数保完整。
   * 去掉 `margin-left:auto`（计数紧贴标题）或给标题 `flex:1` 吃掉计数，这两条就会红。
   */
  it('keeps the count pinned right and lets the title be the one that truncates', () => {
    const styles = readFileSync('products/market-intelligence/desktop/features/macro/economic-calendar/economicCalendar.css', 'utf8')
    const head = styles.slice(styles.indexOf('.mi-calendar-day-list__head > h2'))
    const titleRule = head.slice(0, head.indexOf('}'))
    const countRuleStart = head.indexOf('.mi-calendar-day-list__head > [data-day-summary]')
    const countRule = head.slice(countRuleStart, head.indexOf('}', countRuleStart))
    // 标题：可收缩 + 省略号
    expect(titleRule).toContain('min-width: 0')
    expect(titleRule).toContain('text-overflow: ellipsis')
    // 计数：贴右、不收缩、不换行——它不能被标题吃掉
    expect(countRule).toContain('margin: 0 0 0 auto')
    expect(countRule).toContain('flex: none')
    expect(countRule).toContain('white-space: nowrap')
  })

  /**
   * 「已发布却没值」只给**指标**行加行尾「未提供」；事件型（讲话/会议/报告）永远不加——
   * 它们不是缺值，是本来就没有这个概念。判据用类型，不用「时刻已过且没值」。
   */
  it('adds 未提供 to an indicator row that was published without a value, and never to a speech', async () => {
    const past = '2026-11-13T01:00:00.000Z'
    const indicator = { ...dayEvent('e-missing', '10月家庭债务', past, { measureKeys: [] }), providerActual: null }
    const speech = { ...dayEvent('e-speech', '央行讲话', past, { eventType: 'central-bank-activity' }), providerActual: null }
    await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => [indicator, speech] })
    // 指标行进了「其他」（没有与利率相关的身份）；核心层为空时默认展开，直接能看到行尾两个字。
    const rows = Array.from(rightColumn()!.querySelectorAll('[data-calendar-row]'))
    const indicatorRow = rows.find((row) => row.textContent?.includes('家庭债务'))!
    expect(indicatorRow.textContent).toContain('未提供')
    // 讲话类**也在右列**（用户 2026-11-14：当天事件全部列出），只是行尾不加「未提供」——
    // 那两个字只属于「发布过但没给数值」的指标行。
    const speechRow = rows.find((row) => row.textContent?.includes('央行讲话'))
    expect(speechRow, 'a speech is listed like any other event of the day').not.toBeUndefined()
    expect(speechRow!.textContent).not.toContain('未提供')
  })

  /**
   * 市场侧的重要性是占位值（源里没有这个字段）。**占位值不许参与任何判断**：
   * 抽屉与迷你日历里出现按 `importance` 排序/筛选/画记号，就是把它当成了数据。
   */
  it('never decides anything from 市场的占位重要性', () => {
    for (const path of [
      'capabilities/macro-research/ui/macro-indicator/MacroIndicatorDrawer.tsx',
      'capabilities/event-watch/ui/calendar/MiniReleaseCalendar.tsx'
    ]) {
      const source = readFileSync(path, 'utf8')
      const code = source.split('\n').filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*')).join('\n')
      expect(code).not.toMatch(/\.importance\b/)
    }
  })

  it('says 暂无日程数据 in a month that has no releases', async () => {
    await renderDrawer({
      now: '2026-11-13T10:00:00.000Z',
      readCalendarMonth: async (month: string) => month === '2027-01' ? [] : calendarEvents
    })
    const next = () => document.body.querySelector('button[aria-label="下一个月"]') as HTMLButtonElement
    for (let step = 0; step < 2; step += 1) await act(async () => { next().click() })
    await act(async () => {})
    expect(document.body.querySelector('.mk-minical__h h3')!.textContent).toContain('2027 年 1 月')
    expect(document.body.querySelector('.mk-minical__nodata')?.textContent).toBe('暂无日程数据')
  })
})

function dayEvent(key: string, title: string, scheduledAt: string, input: Readonly<{
  measureKeys?: readonly string[]
  eventType?: MarketCalendarEvent['eventType']
  importance?: MarketCalendarEvent['importance']
}> = {}): MarketCalendarEvent {
  return {
    eventKey: key, title, countryCode: 'US', countryName: '美国',
    eventType: input.eventType ?? 'economic-indicator', importance: input.importance ?? 'high',
    ...(input.measureKeys === undefined ? {} : { measureKeys: input.measureKeys }),
    scheduledAt, consensus: { displayValue: '—' }, providerPrevious: { displayValue: '+0.2%' },
    providerActual: { displayValue: '+0.3%' }, source: 'Narwhal',
    sourceObservedAt: '2026-11-13T00:00:00.000Z', coverage: 'observed-unverified'
  }
}

/** 真库里 11 月的几条（日期是读者时区的日期）。 */
const calendarEvents: readonly MarketCalendarEvent[] = [
  // 读侧时区固定 Asia/Shanghai：这些时刻分别落在 11-13 09:00 / 21:30、11-10 21:30、11-14 13:00。
  dayEvent('e-eia', '上周EIA原油库存变化', '2026-11-13T01:00:00.000Z', { measureKeys: ['US.EIA.CRUDE.STOCKS'] }),
  dayEvent('e-ppi', '10月生产者物价指数(年率)', '2026-11-13T13:30:00.000Z', { measureKeys: ['US.PPI.NSA.YOY'] }),
  dayEvent('e-nfp', '新增就业', '2026-11-13T12:30:00.000Z', { measureKeys: ['US.NONFARM.SA.CHANGE'] }),
  dayEvent('e-cpi', '10月CPI年率', '2026-11-10T13:30:00.000Z', { measureKeys: ['US.CPI.NSA.YOY'] }),
  dayEvent('e-14', '11月消费者信心', '2026-11-14T05:00:00.000Z')
]

/** 名义规模只在详情里（用户 2026-11-26）：点开到期那条事件行，再取那一块；没有就是 null。 */
async function openExpiryDetail(): Promise<HTMLElement | null> {
  const row = document.body.querySelector<HTMLElement>('button[data-market-event]')
  if (row !== null) await act(async () => { row.click() })
  return document.body.querySelector<HTMLElement>('[data-day-expiry]')
}

const rightColumn = () => document.body.querySelector('.mk-col-r')
const rightColumnTitle = () => rightColumn()?.querySelector('h2')?.textContent ?? ''

async function renderDrawer(input: Readonly<{
  now: string
  readCalendarMonth: (month: string, asOf: string) => Promise<readonly unknown[] | null>
  /** 这一次读带的休市标记三态；缺省＝这次读没带这个字段。 */
  dayNotesState?: 'available' | 'unavailable' | 'disabled'
  /** 这一次读带的当月日状态标记（休市 / 半日市 / 延后开市 / 联邦假日）。 */
  dayNotes?: readonly MarketCalendarDayNote[]
  /** 这一次读带的期权月度到期规模（四态）。 */
  optionsExpiry?: readonly MarketCalendarOptionsExpiry[]
  /** 读者时区：缺省上海。到期行的时刻判据要两个时区各跑一次。 */
  timeZone?: string
  calendarBlock?: React.ReactNode
}>): Promise<void> {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone={input.timeZone ?? 'Asia/Shanghai'}>
      <MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN"
        onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text}
        now={input.now} readCalendarMonth={async (month, asOf) => {
          // 用例只关心事件：读入口现在给整页（事件 + 来源状态），包一层在这里。
          const events = await input.readCalendarMonth(month, asOf)
          return events === null ? null : {
            events: events as never, sources: [],
            ...(input.dayNotesState === undefined ? {} : { dayNotesState: input.dayNotesState }),
            ...(input.dayNotes === undefined ? {} : { dayNotes: input.dayNotes }),
            ...(input.optionsExpiry === undefined ? {} : { optionsExpiry: input.optionsExpiry })
          }
        }}
        {...(input.calendarBlock === undefined ? {} : { calendarBlock: input.calendarBlock })} />
    </ShellTimeZoneProvider></ShellLanguageProvider>)
  })
}

const reading: PolicyPathReading = {
  meetingDate: '2026-12-09', daysUntilMeeting: 26, hasProjectionMaterials: true,
  phase: { kind: 'normal' },
  targetRange: { lowerPercent: 3.75, upperPercent: 4 },
  lastDecision: { vote: { for: 10, against: 2 }, outcome: 'no-change' },
  probability: { venue: 'polymarket', asOf: '2026-11-12T02:10:00.000Z', outcome: 'hike-25', value: 0.878, changeInPp24h: 2.1 },
  staleness: 'live'
}

describe('the three simplified cards', () => {
  // 真库里的三条事实：CPI 本期空、上一期 3.7；非农 165/首发布上期 29；核心 PCE 本月没有发布行。
  const facts: readonly MacroIndicatorCardFact[] = [
    { metricKey: 'US.CPI.NSA.YOY', state: 'missing-current', period: '2026-10', releasedAt: '2026-11-10T13:30:00.000Z', previousAsPublished: 3.7, unit: 'percent' },
    { metricKey: 'US.CORE_CPI.NSA.YOY', state: 'missing-current', period: '2026-10', releasedAt: '2026-11-10T13:30:00.000Z', previousAsPublished: 2.6, unit: 'percent' },
    { metricKey: 'US.NONFARM.SA.CHANGE', state: 'provided', period: '2026-10', releasedAt: '2026-11-06T13:30:00.000Z', value: 165, previousAsPublished: 29, unit: 'thousands', source: 'narwhal' },
    { metricKey: 'US.CORE_PCE.SA.YOY', state: 'not-recorded' },
    { metricKey: 'US.UNEMPLOYMENT.SA.RATE', state: 'provided', period: '2026-10', releasedAt: '2026-11-06T13:30:00.000Z', value: 4.1, unit: 'percent', source: 'narwhal' }
  ]

  /**
   * 上一期至少有一条真数的夹具：翻页规则改成「上一期整页没数就不给翻」之后，
   * 要看已发布页的用例必须用这一份——否则箭头是禁用的，翻过去什么也看不到。
   */
  const releasedFacts: readonly MacroIndicatorCardFact[] = facts.map((fact) =>
    fact.metricKey === 'US.CPI.NSA.YOY'
      ? { ...fact, state: 'provided' as const, value: 3.7 }
      : fact.metricKey === 'US.CORE_PCE.SA.YOY'
        ? { ...fact, state: 'provided' as const, value: 3.1, period: '2026-09', releasedAt: '2026-10-30T12:30:00.000Z' }
        : fact)
  /** 给三张卡装上「下一期」，日期由用例指定；PCE 故意不给，用来验证「没有就写暂无排期」。 */
  const withNextRelease = (list: readonly MacroIndicatorCardFact[], releaseAt: string): readonly MacroIndicatorCardFact[] =>
    list.map((fact) => fact.metricKey === 'US.CORE_PCE.SA.YOY'
      ? fact
      : { ...fact, next: { period: '2026-11', releaseAt, timePrecision: 'minute' as const } })

  /** 默认是未来页；要看已发布页的用例先统一翻过去。 */
  const renderReleased = async (cardFacts?: readonly MacroIndicatorCardFact[], cardFactsUnreadable?: boolean) => {
    const rows = await renderCards(cardFacts, cardFactsUnreadable)
    for (let index = 0; index < 3; index += 1) await switchPage(index, 'released')
    return rows
  }

  /** 一张卡位 = 一个轮播；文字取整个卡位（当前页的内容都在里面）。 */
  const carouselText = (index: number): string =>
    document.body.querySelectorAll('[data-pair]')[index]?.textContent ?? ''
  /** 切到另一页：点卡头那颗真按钮（不是手势）。 */
  const switchPage = async (index: number, direction: 'released' | 'next'): Promise<void> => {
    const nav = document.body.querySelectorAll('[data-pair]')[index]?.querySelectorAll<HTMLButtonElement>('.mk-nav button')


    const target = direction === 'next' ? nav?.[1] : nav?.[0]
    await act(async () => { target?.click() })
  }

  /** 用户 2026-11-14：默认打开**未来**那页；左箭头仍能翻回已发布页，数据是同一份。 */
  it('opens on the future page by default and can go back when the released page has numbers', async () => {
    await renderCards(facts)
    // 第 2 张（新增就业）上一期有真数：左箭头可用，能翻回已发布页。
    expect(carouselText(1)).toContain('下次发布')
    await switchPage(1, 'released')
    expect(carouselText(1)).not.toContain('下次发布')
    expect(carouselText(1)).toContain('165')
  })

  /**
   * 上一期四格全空时**不给翻页**（用户 2026-11-19）：CPI 那两张都是 missing-current、没有值，
   * 左箭头禁用，翻过去只会看到四个「未提供」——这正是用户说不要的那一屏。
   */
  it('disables the back arrow when the released page has no numbers at all', async () => {
    await renderCards(facts)
    const nav = document.body.querySelectorAll('[data-pair]')[0]!.querySelectorAll<HTMLButtonElement>('.mk-nav button')
    expect(nav[0]!.disabled).toBe(true)
  })

  /** 倒计时 tag 三档都用强调色：7 天外不是灰，24 小时内才实底反白。 */
  it('colours the countdown tag by how close the release is', async () => {
    // 档位是相对「现在」判的：写死日期会在那天之后自己变红（2026-12-07 就发生过一次）。
    const far = new Date(Date.now() + 20 * 24 * 60 * 60 * 1_000).toISOString()
    await renderCards(withNextRelease(facts, far))
    await switchPage(0, 'next')
    const tag = document.body.querySelectorAll('[data-pair]')[0]?.querySelector('.mk-tag')
    expect(tag?.getAttribute('data-tier')).toBe('far')
  })

  /** 四行全无预期时只剩一句「本期暂无预期」：写「另 4 项」会暗示还有别的内容。 */
  it('says one sentence when every row has no expectation, never 另 N 项', async () => {
    await renderCards(facts)
    await switchPage(0, 'next')
    const cpi = carouselText(0)
    expect(cpi).toContain('本期暂无预期（盘未开）')
    expect(cpi).not.toContain('另 4 项')
    // 只剩一句话时它居中（`mk-card__empty`），不贴着左上角——否则看着像没加载完。
    expect(document.body.querySelector('[data-pair] .mk-card--next .mk-card__empty')).not.toBeNull()
  })

  /** 一到三行缺时逐行写「暂无预期」，不折叠——折叠会把「少数有值」一起藏掉。 */
  it('writes 暂无预期 row by row when only some rows are missing', async () => {    const withOneExpected = facts.map((fact) => fact.metricKey === 'US.CPI.NSA.YOY'
      ? { ...fact, next: { period: '2026-11', releaseAt: '2026-12-10T13:30:00.000Z', timePrecision: 'minute' as const } }
      : fact)
    await renderCards(withOneExpected)
    await switchPage(0, 'next')
    const cpi = carouselText(0)
    expect(cpi).toContain('暂无预期')
    expect(cpi).not.toContain('另 3 项')
  })

  /** 取消整卡变灰，同时时间标签**无条件渲染**：旧了不代表坏了，但要让人看得出多久以前。 */
  it('keeps the card normal and still shows how long ago it was published', async () => {
    await renderReleased(releasedFacts)
    expect(document.body.querySelector('[data-dim="true"]')).toBeNull()
    expect(carouselText(0)).toMatch(/天前|刚发布|昨天发布|前天发布/)
  })
  const cardMainValues = () =>
    Array.from(document.body.querySelectorAll('.mk-vrow dd')).map((cell) => cell.textContent ?? '')

  const renderCards = async (cardFacts?: readonly MacroIndicatorCardFact[], cardFactsUnreadable?: boolean) => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined}
        onRetryPolicy={() => undefined} policyText={text} {...(cardFacts ? { cardFacts } : {})}
        {...(cardFactsUnreadable ? { cardFactsUnreadable: true } : {})} /></ShellLanguageProvider>)
    })
    return Array.from(document.body.querySelectorAll('.mk-card')).map((card) => card.textContent ?? '')
  }

  it('says 未提供 for rows this period did not provide, instead of a blank', async () => {
    await renderReleased(releasedFacts)
    const cpi = carouselText(0)
    expect(cpi).toContain('未提供')
    // 卡面只有字段和值：缺的那几行写「未提供」，解释句进 ⓘ，不在正文里。
    expect(cpi).not.toContain('本期无此数')
  })

  it('shows the payrolls value and the expectation gap chip', async () => {
    await renderReleased(releasedFacts)
    const payrolls = carouselText(1)
    expect(payrolls).toContain('+165K')
    // 「较上期」这一行已从卡面去掉（用户 2026-11-14 定稿）；卡上给的是预期差。
    expect(payrolls).not.toContain('较上期')
  })

  /**
   * 「下次发布」在轮播的**未来页**上：切过去才看得到。原来那套「同月找不到就读下个月」的现算已删，
   * 现在读模型的唯一实现（`fact.next`），三条验收（三个月后 / 今天还没到点 / 今天只有日期）在下一组。
   */
  it('shows the next release on the future page, and hides the line when the read model has none', async () => {
    await renderCards(withNextRelease(facts, '2026-12-10T13:30:00.000Z'))
    await switchPage(0, 'next')
    expect(carouselText(0)).toContain('下次发布')
    expect(carouselText(0)).toContain('12-10')
    // 核心 PCE 没有排期 → 未来页写「暂无排期」，已发布页写「本月未发布」（两页各说各自的）。
    await switchPage(2, 'next')
    expect(carouselText(2)).toContain('暂无排期')
  })

  it('does not read a second month for 下次发布 anymore', async () => {
    const reads: string[] = []
    const readCalendarMonth = async (month: string) => {
      reads.push(month)
      return { events: calendarEvents, sources: [] }
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><ShellTimeZoneProvider timeZone="Asia/Shanghai">
        <MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text}
          now="2026-11-13T10:00:00.000Z" readCalendarMonth={readCalendarMonth}
          cardFacts={withNextRelease(facts, '2026-12-10T13:30:00.000Z')} />
      </ShellTimeZoneProvider></ShellLanguageProvider>)
    })
    expect(new Set(reads)).toEqual(new Set(['2026-11']))
  })

  /**
   * 原来这里有一条「下个月那次读失败 → 这一格说暂时读不到」。
   * 那个路径已经不存在：`next` 由读数服务给出，读失败会让**整份读数**失败，
   * 由「says 暂时读不到 when the read failed」那条接管——同一件事，覆盖整卡而不是一格。
   */

  it('says 未提供 on every PCE row because this month has no release row', async () => {
    await renderReleased(releasedFacts)
    const pce = carouselText(2)
    expect(pce).toContain('未提供')
    expect(pce).not.toContain('+165K')
  })

  it('never shows a number on a card when the facts were not read at all', async () => {
    // 没有 facts 时上一期没有内容、左箭头本来就禁用：看默认页即可。
    const cards = await renderCards()
    expect(cards).toHaveLength(3)
    // 一格数都不许出现（「未提供」两个字是「来源没给」的意思，也不能拿来顶）。
    expect(cards.join('')).not.toMatch(/\d/u)
    expect(cards.join('')).not.toContain('示意数据')
  })

  it('says 读取失败 when the read failed, never 未提供', async () => {
    // 产品 41 号文：读失败写「读取失败」，与「未提供」分开。
    const cards = await renderCards(undefined, true)
    expect(cards.join('')).toContain('读取失败')
    expect(cards.join('')).not.toContain('未提供')
  })
})

describe('policy card inside the drawer', () => {
  it('draws the reading the host already has, not a second read', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text} policyReading={reading} /></ShellLanguageProvider>)
    })
    const slot = document.body.querySelector('.mk-policy-slot')!
    expect(slot.querySelector('.mi-policy-card')).not.toBeNull()
    expect(slot.textContent).toContain('87.8%')
  })

  it('shows the unreadable form rather than inventing a number', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text} /></ShellLanguageProvider>)
    })
    const slot = document.body.querySelector('.mk-policy-slot')!
    expect(slot.textContent).not.toContain('%')
  })
})

describe('the note lives in the info popover', () => {
  const note = macroIndicatorDrawerText['zh-CN'].rateNote

  it('keeps the explanation out of the body text', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text} /></ShellLanguageProvider>)
    })
    const head = document.body.querySelector('.mk-sechead')!
    expect(head.textContent).not.toContain('纵轴＝加权期望')
    expect(head.textContent).not.toContain('零以上')
  })

  it('shows the same sentence inside the icon popover, and the icon precedes the readout', async () => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text} /></ShellLanguageProvider>)
    })
    const head = document.body.querySelector('.mk-sechead')!
    // 读屏名归平台的 `helpTrigger`（`ui.help.trigger`）：同一个 ⓘ 在哪一页都是这一句。
    const trigger = head.querySelector('button[aria-label="查看说明"]') as HTMLButtonElement
    expect(trigger).not.toBeNull()
    // 标题 → ⓘ → 读数：图标必须在读数之前，不能跟到数字后面。
    const readout = head.querySelector('.mk-sec__v')!
    expect(trigger.compareDocumentPosition(readout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(trigger.getAttribute('aria-describedby')).toBeTruthy()
    await act(async () => { trigger.click() })
    expect(document.body.textContent).toContain(note)
    expect(document.body.textContent).toContain('零以上')
  })
})

describe('expectation curve inside the drawer', () => {
  const early = { 'no-change': 0.2, 'hike-25': 0.75, 'hike-50-plus': 0.03, 'cut-25': 0.01, 'cut-50-plus': 0.01 }
  const late = { 'no-change': 0.1, 'hike-25': 0.8, 'hike-50-plus': 0.05, 'cut-25': 0.04, 'cut-50-plus': 0.01 }
  const withSeries: PolicyPathReading = {
    ...reading,
    probability: {
      ...reading.probability!,
      expectationChange24hBp: 0.4,
      series: [
        { at: '2026-10-30T00:00:00.000Z', values: early },
        { at: '2026-11-12T23:00:00.000Z', values: late }
      ]
    }
  }

  const render = async (drawerReading?: PolicyPathReading) => {
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text}
        {...(drawerReading ? { policyReading: drawerReading } : {})} /></ShellLanguageProvider>)
    })
  }

  /**
   * 标题右侧那颗小箭头（用户 2026-11-27）：地址来自读数里的 `probability.marketUrl`，
   * 有才渲染、href 就是那一条；没有就一个链接都不留（不许拼 URL、也不许整卡可点）。
   */
  it('puts the market link next to the title only when the reading carries the address', async () => {
    const url = 'https://polymarket.com/event/fed-decision-in-december?tid=42'
    await render({ ...withSeries, probability: { ...withSeries.probability!, marketUrl: url } })
    const link = document.body.querySelector<HTMLAnchorElement>('[data-market-link]')
    expect(link, '有地址就要有箭头').not.toBeNull()
    expect(link!.getAttribute('href')).toBe(url)
    expect(link!.getAttribute('target')).toBe('_blank')
    // 它在标题那一行（不是整卡、也不是图上的某个位置）。
    const title = document.body.querySelector('.mk-sec__title')!
    expect(title.querySelector('[data-market-link]')).not.toBeNull()
    expect(document.body.querySelectorAll('a[data-market-link]')).toHaveLength(1)

    await act(async () => root?.unmount())
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined} onRetryPolicy={() => undefined} policyText={text} policyReading={withSeries} /></ShellLanguageProvider>)
    })
    expect(document.body.querySelector('[data-market-link]'), '没有地址就不许有箭头').toBeNull()
  })

  it('draws the stored series: 25×hike25 + 50×hike50+ − 25×cut25 − 50×cut50+', async () => {
    await render(withSeries)
    // 末点：25×0.8 + 50×0.05 − 25×0.04 − 50×0.01 = 21.0bp，一位小数。
    expect(document.body.querySelector('.mk-sec__v')?.textContent).toBe('21.0bp')
    expect(document.body.querySelector('.mk-sec__d')?.textContent).toBe('↑ +0.4bp · 较上一日')
    const plot = document.body.querySelector('.mk-plot')!
    expect(plot.querySelector('.mk-plot__svg')).not.toBeNull()
    expect(plot.querySelector('.state-view')).toBeNull()
    // 数据全为正：零轴贴底，不出现蓝区（C3）。
    expect(plot.querySelector('rect[fill="url(#mk-g-blue)"]')).toBeNull()
  })

  it('says the market just opened instead of printing +0.0bp', async () => {
    const { expectationChange24hBp: _dropped, ...withoutChange } = withSeries.probability!
    await render({ ...withSeries, probability: withoutChange })
    // 两点＝这一场盘口刚开市（界面设计 2026-12-10 签字的文案）；不是 +0.0bp，也不再是「无历史可比」。
    expect(document.body.querySelector('.mk-sec__d')?.textContent).toBe('这一场盘口刚开市，还没有可比的历史')
  })

  it('says nothing about a comparison when the series already shows the history', async () => {
    // 三点以上、只是够不到 24 小时：曲线自己就把这段历史画出来了，再写「无历史可比」是自相矛盾。
    const { expectationChange24hBp: _dropped, ...withoutChange } = withSeries.probability!
    await render({
      ...withSeries,
      probability: {
        ...withoutChange,
        series: [
          { at: '2026-10-30T00:00:00.000Z', values: early },
          { at: '2026-11-06T12:00:00.000Z', values: early },
          { at: '2026-11-12T23:00:00.000Z', values: late }
        ]
      }
    })
    expect(document.body.querySelector('.mk-sec__d')).toBeNull()
  })

  it('turns an unreadable read into the error state with one retry action, and draws no curve', async () => {
    await render()
    const plot = document.body.querySelector('.mk-plot')!
    expect(plot.querySelector('.mk-plot__svg')).toBeNull()
    expect(plot.querySelector('.state-view--error')).not.toBeNull()
    expect(document.body.querySelector('.mk-sec__v')?.textContent).toBe('暂时读不到')
  })

  it('bins the real volume — 1662 observations must not become 1662 vertices', async () => {
    const start = Date.parse('2026-10-30T10:46:22.223Z')
    const step = (13.5 * 86_400_000) / 1661
    const series = Array.from({ length: 1662 }, (_unused, index) => ({
      at: new Date(start + index * step).toISOString(),
      values: late
    }))
    await render({ ...withSeries, probability: { ...withSeries.probability!, series } })
    const line = document.body.querySelector('.mk-plot__svg path[stroke="var(--accent)"]')
    expect(line).not.toBeNull()
    const vertices = (line!.getAttribute('d')!.match(/[ML]/g) ?? []).length
    // 顶点数只由箱数决定（每箱 3px，图宽几百像素 → 一百多个箱），与观测条数无关。
    // happy-dom 量的宽度不稳，所以这里钉的是量级：远少于 1662，且不是几个点糊过去。
    expect(EXPECTATION_BIN_PX).toBe(3)
    expect(vertices).toBeGreaterThan(80)
    expect(vertices).toBeLessThan(200)
  })

  it('marks a release on the curve only when the curve actually moved', async () => {
    const before = { 'no-change': 0.45, 'hike-25': 0.5, 'hike-50-plus': 0.03, 'cut-25': 0.01, 'cut-50-plus': 0.01 }
    const after = { 'no-change': 0.25, 'hike-25': 0.7, 'hike-50-plus': 0.03, 'cut-25': 0.01, 'cut-50-plus': 0.01 }
    const reading: PolicyPathReading = {
      ...withSeries,
      probability: {
        ...withSeries.probability!,
        series: [
          { at: '2026-11-10T13:20:00.000Z', values: before },
          { at: '2026-11-10T13:40:00.000Z', values: after }
        ]
      }
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<ShellLanguageProvider language="zh-CN"><MacroIndicatorDrawer slots={macroIndicatorDrawerSlots} locale="zh-CN" onClose={() => undefined}
        onRetryPolicy={() => undefined} policyText={text} policyReading={reading}
        releaseEvents={[{ at: '2026-11-10T13:30:00.000Z', label: '10月未季调消费者物价指数(年率)', eventNameKey: 'US.CORE_CPI.SA.MOM', measureKeys: ['US.CORE_CPI.SA.MOM', 'US.CPI.NSA.YOY'] }]} /></ShellLanguageProvider>)
    })
    // 期望差：25×(0.70−0.50) = +5.0bp，标注贴在图顶。
    expect(document.body.querySelector('.mk-plot__svg')?.textContent).toContain('↑ +5.0bp CPI 年率')
  })

  it('shows no annotation when the host passes no events', async () => {
    await render(withSeries)
    expect(document.body.querySelector('.mk-plot__svg')?.textContent ?? '').not.toContain('bp CPI')
  })

  it('does not draw the chart before the cell has been measured', async () => {
    stubLayout(0, 0)
    await render(withSeries)
    expect(document.body.querySelector('.mk-plot__svg')).toBeNull()
    // 占位仍在：格子不塌，布局不跳。
    expect(document.body.querySelector('.mk-plot')).not.toBeNull()
  })

  it('draws exactly at the measured cell width, never wider', async () => {
    await render(withSeries)
    const svg = document.body.querySelector('.mk-plot__svg')!
    expect(Number(svg.getAttribute('width'))).toBe(490)
    const cell = document.body.querySelector('.mk-plot') as HTMLElement
    expect(Number(svg.getAttribute('width'))).toBeLessThanOrEqual(cell.clientWidth)
  })

  it('shows the empty state, not a flat line, when the reading carries no points', async () => {
    const { series: _noSeries, ...probability } = withSeries.probability!
    await render({ ...withSeries, probability })
    const plot = document.body.querySelector('.mk-plot')!
    expect(plot.querySelector('.mk-plot__svg')).toBeNull()
    expect(plot.querySelector('.state-view--empty')).not.toBeNull()
  })
})

/**
 * 用户 2026-11-15：打开事件详情时，**日历抽屉本身不许往左挪**，要始终贴在右边。
 *
 * antd `Drawer` 的推动规则：**内层**打开时会调用外层的 `push()`（这步不看内层自己的 `push`
 * 参数），外层用**它自己**的 `pushDistance` 做 `translateX(-距离)`，默认 180。所以
 * `push={false}` 必须加在**外层**那只抽屉上；加在内层是没用的（那控制的是内层的子抽屉）。
 * 这条拿源码断外层的 `<Drawer>` 带 `push={false}`：改回去即红。
 */
it('pins the indicator drawer so an inner drawer cannot push it left', () => {
  const source = readFileSync('capabilities/macro-research/ui/macro-indicator/MacroIndicatorDrawer.tsx', 'utf8')
  const drawerOpen = source.indexOf('<Drawer')
  expect(drawerOpen).toBeGreaterThan(-1)
  const head = source.slice(drawerOpen, source.indexOf('>', drawerOpen))
  expect(head).toContain('push={false}')
})

/**
 * 用户 2026-11-15（第三次、最终口述）：**类型组照旧，经济指标组内再按分级分子组**。
 *
 * 三层：① 经济指标 / 金融事件 / 央行活动；② 只对经济指标再拆 一级/二级/未分级（标题带条数，
 * 子组条数之和 = 该组总数）；③ 央行活动、金融事件不再拆分级——它们本来没有指标码。
 * 把分级子组去掉 → 红；把类型组并成「其他指标」→ 也红。
 */
it('groups by importance: tier 1, tier 2, high-importance events, then the folded rest', async () => {
  const mixed = [
    dayEvent('e-tier1', '10月消费者物价指数(年率)', '2026-11-13T01:00:00.000Z', { measureKeys: ['US.CPI.NSA.YOY'] }),
    dayEvent('e-tier2', '第三季度GDP(年化季率)', '2026-11-13T01:30:00.000Z', { measureKeys: ['US.GDP.SA.ANNUALIZED_QOQ'] }),
    dayEvent('e-tier0', '10月零售销售(月率)', '2026-11-13T01:45:00.000Z'),
    dayEvent('e-speech', '央行讲话', '2026-11-13T02:00:00.000Z', { eventType: 'central-bank-activity', importance: 'high' }),
    dayEvent('e-stock', '上周EIA原油库存变化', '2026-11-13T03:00:00.000Z', { eventType: 'financial-event', importance: 'low' })
  ]
  await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => mixed })
  const list = document.body.querySelector('.mk-col-r .mi-calendar-day-list')!
  const headings = [...list.querySelectorAll('h3')].map(node => node.textContent ?? '')
  // 四段：一级、二级置顶；高重要性事件单独一段、不折叠；其余折起来（标题在折叠头里，不是 h3）。
  expect(headings.some(heading => heading.startsWith('一级指标 · '))).toBe(true)
  expect(headings.some(heading => heading.startsWith('二级指标 · '))).toBe(true)
  expect(list.textContent).toContain('高重要性事件')
  expect(list.textContent).toContain('其余')
  // 不再按事件类型分两层。
  expect(list.textContent).not.toContain('经济指标 · ')
  expect(list.textContent).not.toContain('央行活动 · ')
})

/**
 * 用户 2026-11-15：把「接下来要看的」那一块收到抽屉右列**上方**，事件列表放它下面。
 * 块由 layout 用**它自己那份 cardData** 构造后作为节点注入——抽屉不复制写法、也不新读一次日历。
 */
it('renders the injected calendar block above the day list, without reading the calendar again', async () => {
  await renderDrawer({ now: '2026-11-13T10:00:00.000Z', readCalendarMonth: async () => calendarEvents,
    calendarBlock: <div data-test-calendar-block="">接下来要看的</div> })
  const rail = document.body.querySelector('.mk-col-r')!
  const injected = rail.querySelector('[data-test-calendar-block]')
  const list = rail.querySelector('.mi-calendar-day-list')
  expect(injected, 'the block is drawn from the injected node').not.toBeNull()
  expect(list).not.toBeNull()
  // 顺序：块在前、列表在后（同一个滚动区里）。
  expect(injected!.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})
