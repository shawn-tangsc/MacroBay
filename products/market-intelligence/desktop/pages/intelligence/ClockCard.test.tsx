// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ClockCard } from './ClockCard'
import {
  buildClockCardModel, clockCardCenter, clockCardGeometry, clockArrowGeometry, clockRingPoint,
  type ClockScheduleMetric
} from './clockCardModel'
import { clockCardText } from './clockCardText'

const text = clockCardText['zh-CN']
const today = '2026-11-24'

const build = (input: Omit<Parameters<typeof buildClockCardModel>[0], 'names' | 'categoryNames'>):
ReturnType<typeof buildClockCardModel> => buildClockCardModel({
  names: text.names, categoryNames: text.categories, ...input
})

/** 真库形状（2026-11-24）：核心 PCE 1 天后、非农 10 天、政策 12-09 15 天、CPI 12-10 16 天。 */
const metrics: readonly ClockScheduleMetric[] = [
  { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy',
    nextRelease: { date: '2026-11-25', expected: '3.12%', expectedFromMarket: true as const } },
  { metricKey: 'US.CORE_PCE.MOM', nameKey: 'corePceMom', nextRelease: { date: '2026-11-25' } },
  { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
    nextRelease: { date: '2026-12-04', expected: '+88K', expectedFromMarket: true as const }, periodDays: 28 },
  { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate',
    nextRelease: { date: '2026-12-09', expected: '92.9%' }, periodDays: 42, policyOutcome: 'hike-25' },
  { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy',
    nextRelease: { date: '2026-12-10', expected: '3.7%', expectedFromMarket: true as const }, periodDays: 30 }
]

let root: Root | null = null
afterEach(async () => { await act(async () => root?.unmount()); root = null; document.body.replaceChildren() })

async function render(overrides: Partial<Parameters<typeof ClockCard>[0]> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const opened: string[] = []
  await act(async () => root!.render(<ClockCard
    model={build({ today, metrics })}
    text={text}
    actionLabelKey="pages.intelligence.portal.calendarCard.openCalendar"
    onOpenDetail={() => opened.push('detail')}
    onOpenCalendar={() => opened.push('calendar')}
    resolveText={(key) => key}
    {...overrides}
  />))
  return { host, opened }
}

/** 四支箭头的路径点必须落在 r101（箭尖）或 r91（箭底）上。 */
it('draws one arrow per category, tip on the orbit and base inside it', async () => {
  const { host } = await render()
  const arrows = [...host.querySelectorAll<SVGPathElement>('path.mi-clock__arrow')]
  expect(arrows.map((arrow) => arrow.getAttribute('class'))).toEqual([
    'mi-clock__arrow is-rate', 'mi-clock__arrow is-cpi', 'mi-clock__arrow is-payrolls', 'mi-clock__arrow is-pce'
  ])
  for (const arrow of arrows) {
    const d = arrow.getAttribute('d') ?? ''
    for (const [, , x, y] of d.matchAll(/([ML])(-?[\d.]+) (-?[\d.]+)/gu)) {
      const radius = Math.hypot(Number(x) - clockCardCenter.svgX, Number(y) - clockCardCenter.svgY)
      expect([clockArrowGeometry.baseRadius, clockArrowGeometry.tipRadius]
        .some((value) => Math.abs(radius - value) <= 1.5), `${arrow.getAttribute('class')} 的点在 r71 或 r81 上`).toBe(true)
    }
  }
  // 箭头是装饰：读者读的是名字，图形本身不进无障碍树。
  for (const arrow of arrows) expect(arrow.getAttribute('aria-hidden')).toBe('true')
})

/** 名字挂在轨道外侧：四个真按钮，各自带「类名 + 日期 + 天数」的可访问名。 */
it('hangs four category names outside the ring, each a real button', async () => {
  const { host } = await render()
  const names = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__category-name')]
  expect(names.map((name) => name.textContent)).toEqual(['利率', 'CPI', '非农', 'PCE'])
  expect(names[0]!.getAttribute('aria-label')).toBe('利率，12–09 · 15 天后')
  expect(names[1]!.getAttribute('aria-label')).toBe('CPI，12–10 · 16 天后')
  // 每个名字盒的位置来自模型（`left/top` 是盒子中心，CSS 用 translate(-50%,-50%) 居中）。
  for (const name of names) {
    // Popover 会把自己的锚点 span 包在按钮外面，所以要往上找到名字盒本身。
    const box = name.closest<HTMLElement>('.mi-clock__category')!
    expect(box.style.left, '名字盒的 left 来自模型').not.toBe('')
    expect(box.style.top).not.toBe('')
  }
})

/** 名字绝对定位、四类箭头各自的颜色、12 点只剩圆点：都钉在样式表里。 */
it('positions the names absolutely and colours only the arrows', () => {
  const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
  const category = /\.mi-clock__category \{([^}]*)\}/u.exec(css)?.[1] ?? ''
  expect(category, '名字必须是绝对定位（少了它四个名字会落回文档流）').toMatch(/position:\s*absolute/u)
  expect(category).toMatch(/translate\(-50%,\s*-50%\)/u)
  for (const [categoryKey, token] of [
    ['rate', '--mi-clock-cat-rate'], ['cpi', '--mi-clock-cat-cpi'],
    ['payrolls', '--mi-clock-cat-payrolls'], ['pce', '--mi-clock-cat-pce']
  ] as const) {
    expect(css, `${categoryKey} 的箭头颜色`).toContain(`.mi-clock__arrow.is-${categoryKey} { fill: var(${token});`)
  }
  // 名字不跟着染色（浅色主题下青色做 11px 文字不过线）：名字的颜色只有 --text。
  const nameRule = /\.mi-clock__category-name \{([^}]*)\}/u.exec(css)?.[1] ?? ''
  // 光字牌的文字是冷白（原型 #f4f9ff）+ 光晕，不再是正文色；类别色只上描边。
  // 光字牌的文字走 token（`--mi-clock-name-ink`），类别色只上描边。
  expect(nameRule).toContain('color: var(--mi-clock-name-ink)')
  expect(nameRule).not.toContain('--mi-clock-cat-')
})

/** 「现在」那支三角删掉（用户 2026-11）：环上只留四支类别箭头。 */
it('drops the 12 o’clock triangle and draws no dot of our own', async () => {
  const { host } = await render()
  const paths = [...host.querySelectorAll<SVGPathElement>('path')].map((path) => path.getAttribute('d'))
  // 12 点那支「现在」三角早删了：环上只剩四类（+结构日）箭头，没有任何 pointer 路径。
  const nowText = [...host.querySelectorAll('text')].map((node) => node.textContent)
  expect(nowText).not.toContain('现在')
  // 用户 2026-12-08：我们自己画的**状态圆点**一个都不要（底部那个圆点不需要）。
  // 流光的头部光斑是光纤本身（`.mi-clock__flow-head`），不算状态点。
  expect(host.querySelectorAll('.mi-clock__svg circle.mi-clock__nowmark, .mi-clock__svg circle.mi-clock__zoneend')).toHaveLength(0)
})

/** 底部溢出行整行删掉（用户 2026-11：「本来就是几个大类」）。 */
it('no longer renders the overflow line', async () => {
  const { host } = await render()
  expect(host.querySelector('[data-clock-overflow]')).toBeNull()
  const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
  expect(css).not.toContain('.mi-clock__overflow')
})

/**
 * 数据形状不合（宿主还在传上一版）时**不白屏**：整卡换成「暂时读不到」。
 * 2026-11-24 真机就是在这里白掉的。
 */
it('shows 暂时读不到 instead of crashing when the model shape is stale', async () => {
  const { host } = await render({ model: { center: undefined } as never })
  expect(host.querySelector('[data-clock-shape-unreadable]')?.textContent).toBe('暂时读不到')
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
  const legacy = document.createElement('div')
  document.body.append(legacy)
  root = createRoot(legacy)
  await act(async () => root!.render(<ClockCard
    model={{ arrows: undefined, notes: undefined } as never}
    text={text}
    actionLabelKey="pages.intelligence.portal.calendarCard.openCalendar"
    onOpenDetail={() => undefined}
    onOpenCalendar={() => undefined}
    resolveText={(key) => key} />))
  expect(legacy.querySelector('[data-clock-shape-unreadable]')).not.toBeNull()
})

/** 数据形状不合但不缺 categories 时也不炸（缺字段一律降级，不抛）。 */
it('degrades instead of throwing when only the ring fields are missing', async () => {
  const { host } = await render({ model: { arrows: [], notes: [], center: undefined } as never })
  expect(host.querySelector('[data-clock-shape-unreadable]')).toBeNull()
  expect(host.querySelectorAll('path.mi-clock__arrow')).toHaveLength(0)
})

/** 环上流光的旋转轴必须是环心（用户 2026-11「流光看不见了」）。 */
it('drives the flow animation from the ring centre, not from a hard-coded pixel', async () => {
  const { host } = await render()
  const card = host.querySelector<HTMLElement>('.mi-clock')!
  expect(card.style.getPropertyValue('--mi-clock-center-x')).toBe(`${clockCardCenter.svgX}px`)
  expect(card.style.getPropertyValue('--mi-clock-center-y')).toBe(`${clockCardCenter.svgY}px`)
  expect(clockCardCenter.svgX).toBe(clockCardGeometry.cardWidth / 2)
  const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
  // 流光绕圆心转：transform-origin 取圆心变量（来自几何常量），8 秒一圈。
  const flow = /\.mi-clock__orbit \{([^}]*)\}/u.exec(css)?.[1] ?? ''
  expect(flow).toContain('transform-origin: var(--mi-clock-center-x, 50%) var(--mi-clock-center-y, 50%)')
  // 2026-12-09：不再常驻自转（那让 GPU 一直忙）——播一次停在 180deg，亮端朝下。
  expect(flow).toContain('animation: mi-clock-spin 8s linear 1 forwards')
  expect(flow).not.toContain('infinite')
  // 减动效时必须写终值：`animation: none` 会退回 0deg，那是透明端朝下，看起来像坏了。
  expect(css).toContain('.mi-clock__orbit { animation: none; transform: rotate(180deg); }')
})

/**
 * 断口不许跟着光转（用户 2026-12「流光又断」的真因）。
 *
 * 现在两层是父子：`.mi-clock__flow` **不转**、遮罩就是 210°–240° 那一刀；
 * 里面 `.mi-clock__orbit` 才自转、遮罩是环带（圆环自转等于没转）。
 * 判据：会转的那层身上不许出现断口的角度；断口只在**不动**的那层上。
 */
it('keeps the 7–8 o’clock cut on the layer that does not spin', async () => {
  const { host } = await render()
  const clips = [...host.querySelectorAll('.mi-clock__flow')]
  const spins = [...host.querySelectorAll('.mi-clock__orbit')]
  // 硬边 + 柔光：各一层不动的裁剪层、各一个自转的圆。
  expect(clips).toHaveLength(2)
  expect(spins).toHaveLength(2)
  for (const spin of spins) {
    // 自转那层只吃环带半径，不碰断口角。
    expect(spin.classList.contains('mi-clock__orbit')).toBe(true)
    expect(spin.closest('.mi-clock__flow')).not.toBeNull()
  }
  for (const clip of clips) {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
    const rule = /\.mi-clock__flow \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(rule).toContain('var(--mi-clock-flow-break-from)')
    expect(clip.getAttribute('style')).toBeNull()
  }
  const card = host.querySelector<HTMLElement>('.mi-clock')!
  // 断口角与环带半径都由几何常量挂成变量，样式表里没有第二份。
  expect(card.style.getPropertyValue('--mi-clock-flow-break-from')).toBe('210deg')
  expect(card.style.getPropertyValue('--mi-clock-flow-break-to')).toBe('240deg')
  expect(card.style.getPropertyValue('--mi-clock-flow-in')).toBe('81.3px')
  expect(card.style.getPropertyValue('--mi-clock-flow-out')).toBe('83.3px')
  expect(card.style.getPropertyValue('--mi-clock-flow-gradient')).toContain('linear-gradient(180deg')
})

/** 卡本体仍是 A 方案的 252×248（用户拍过），改尺寸要有人重新核一遍。 */
it('draws the card at the size the user asked for', () => {
  const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
  expect(css).toMatch(/\.mi-clock \{[^}]*width: 252px; height: 248px;/u)
  expect(css).toMatch(/\.mi-clock__svg \{[^}]*width: 252px; height: 248px;/u)
  // 名字卡仍在 r92 带里，中心块 110×84（用户 2026-12-08 半径表），英雄数字 30 不降档。
  expect(css).toMatch(/\.mi-clock__core \{[^}]*width: 106px; height: 80px;/u)
})

/** 环上不再有牌子：`.mi-clock__node` 那套连同样式一起删干净。 */
it('removed the plaque layer entirely', () => {
  const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
  expect(css).not.toContain('.mi-clock__node')
  expect(css).not.toContain('--mi-clock-plaque-max-width')
})

/**
 * 浮层里**有预期值的那几个数字标橘黄**（用户 2026-11），没预期的行与概率行都不上色。
 * 断言落在「数字那一层」上：整行染黄、把「未提供」也染黄、或把政策那行的概率染黄，都算红。
 */
it('colours only the expected numbers in the hover detail', async () => {
  const { host } = await render()
  // 打开 PCE 那张：这一类的两条读数一条有预期（核心 PCE 年率）、一条没有。
  const pce = host.querySelector<HTMLButtonElement>('button.mi-clock__category-name[aria-expanded]')!
  const pceButton = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__category-name')]
    .find((button) => button.textContent === 'PCE')!
  expect(pce).not.toBeNull()
  await act(async () => pceButton.click())
  const rows = [...document.querySelectorAll('.mi-clock__category-detail li')].map((row) => row.textContent)
  expect(rows).toContain('核心 PCE 年率（季调） 预期 3.12%')
  const values = [...document.querySelectorAll('.mi-clock__category-value')].map((node) => node.textContent)
  expect(values).toEqual(['3.12%'])
  // 整行不是橘色：只有数字那层带类，「未提供」那行一个都没有。
  for (const row of document.querySelectorAll('.mi-clock__category-detail li')) {
    if ((row.textContent ?? '').includes('未提供')) expect(row.querySelector('.mi-clock__category-value')).toBeNull()
  }
})

/** 政策那行是盘口概率，不是预期：不带橘色那一层。 */
it('leaves the policy probability uncoloured', async () => {
  const { host } = await render()
  const rate = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__category-name')]
    .find((button) => button.textContent === '利率')!
  await act(async () => rate.click())
  const detail = document.querySelector<HTMLElement>('.mi-clock__category-detail')!
  const detailText = detail.textContent ?? ''
  expect(detailText).toContain('92.9%')
  expect(detail.querySelector('.mi-clock__category-value')).toBeNull()
})

/** 橘色只从 `--caution` 来，不新造色值、不写死 hex。 */
it('takes the expected-value colour from the caution token', () => {
  const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
  const rule = /\.mi-clock__category-value \{([^}]*)\}/u.exec(css)?.[1] ?? ''
  expect(rule).toContain('color: var(--caution)')
  expect(rule).not.toMatch(/#[0-9a-f]{3,8}/iu)
})

/**
 * 颜色不是标签（情报模块产品经理 2026-11）：把橘色那一层拿掉，读者仍然要读得出这是预期值。
 * 黑白截图、色觉障碍、读屏三种场景里只剩文字，所以句子里那个词是必需的，颜色只作强化。
 */
it('still reads as an expectation after the colour is gone', async () => {
  const { host } = await render()
  const pce = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__category-name')]
    .find((button) => button.textContent === 'PCE')!
  await act(async () => pce.click())
  const row = [...document.querySelectorAll<HTMLElement>('.mi-clock__category-detail li')]
    .find((node) => (node.textContent ?? '').includes('3.12%'))!
  // 把上色那一层当成普通文字：句子本身必须还写着「预期」。
  row.querySelector('.mi-clock__category-value')!.replaceWith(...Array.from(row.querySelector('.mi-clock__category-value')!.childNodes))
  expect(row.textContent).toContain('预期 3.12%')
  // 两种语言都不能只剩一个裸数字：名字与数字之间必须有词。
  for (const locale of ['zh-CN', 'en-US'] as const) {
    expect(clockCardText[locale].categoryEntry, `${locale} 的预期句`).toMatch(/\{name\} [^{}]+ \{value\}/u)
  }
})

/**
 * 刚发布的那期还在环上（用户 2026-11-26）：箭头落过去区，浮层按「已发布」说，给实际值。
 * 已发布的那一行**不上橘色**——橘色只表示预期，靠「已发布」三个字说明它是谁。
 */
it('says 已发布 and the actual value when the release just happened', async () => {
  const released = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy',
      lastRelease: { date: '2026-11-25', at: '2026-11-25T13:30:00.000Z', value: '3.26%' },
      nextRelease: { date: '2026-12-23', expected: '3.00%', expectedFromMarket: true as const },
      periodDays: 28 }
  ]
  const { host } = await render({ model: build({ today: '2026-11-25', metrics: released }) })
  const pce = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__category-name')]
    .find((button) => button.textContent === 'PCE')!
  expect(pce.getAttribute('aria-label')).toBe('PCE，11–25 · 今天')
  await act(async () => pce.click())
  const detail = document.querySelector<HTMLElement>('.mi-clock__category-detail')!
  // 时间只在分组标题：已发布组写日期，未来组写日期 + 倒计时；行内一个时间都没有。
  expect([...detail.querySelectorAll('.mi-clock__category-group')].map((node) => node.textContent))
    .toEqual(['11–25', '12–23 · 28 天后'])
  expect(detail.textContent).toContain('核心 PCE 年率（季调） 已发布 3.26%')
  // 已发布那一行没有橘色那一层；下一期的预期行仍带它。
  const rows = [...detail.querySelectorAll('li')]
  const releasedRow = rows.find((row) => (row.textContent ?? '').includes('已发布'))!
  expect(releasedRow.querySelector('.mi-clock__category-value')).toBeNull()
  const expectedRow = rows.find((row) => (row.textContent ?? '').includes('预期'))!
  expect(expectedRow.querySelector('.mi-clock__category-value')?.textContent).toBe('3.00%')
})

/**
 * 行内不再带时间（用户 2026-11-26）：满屏「· 11-25 · 1 天前」那种重复日期不许回来。
 * 判据落在**行**上：任何一行里都不许出现「天前 / 天后 / MM–DD」；时间只在两个组标题里。
 */
it('keeps every date out of the rows and only in the two group headings', async () => {
  const entries = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy',
      lastRelease: { date: '2026-11-25', at: '2026-11-25T13:30:00.000Z', value: '3.26%' },
      nextRelease: { date: '2026-12-23', expected: '3.00%', expectedFromMarket: true as const },
      periodDays: 28 }
  ]
  const { host } = await render({ model: build({ today: '2026-11-25', metrics: entries }) })
  const pce = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__category-name')]
    .find((button) => button.textContent === 'PCE')!
  await act(async () => pce.click())
  const detail = document.querySelector<HTMLElement>('.mi-clock__category-detail')!
  const rows = [...detail.querySelectorAll('li')].map((row) => row.textContent ?? '')
  expect(rows.length).toBeGreaterThanOrEqual(2)
  for (const row of rows) {
    expect(row, `行里不许有倒计时：${row}`).not.toMatch(/天前|天后/u)
    expect(row, `行里不许有日期：${row}`).not.toMatch(/\d{2}–\d{2}/u)
  }
  // 两个组标题：已发布只写日期（不带「1 天前」），未来写日期 + 倒计时。
  const groups = [...detail.querySelectorAll<HTMLElement>('.mi-clock__category-group')].map((node) => node.textContent)
  expect(groups).toEqual(['11–25', '12–23 · 28 天后'])
  // 文案模板里那两段 `· {when}` 已去掉，别留着没人用的参数。
  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const key of ['categoryEntry', 'categoryEntryNoValue', 'categoryEntryOdds', 'categoryEntryReleased'] as const) {
      expect(clockCardText[locale][key], `${locale} ${key}`).not.toContain('{when}')
    }
  }
})

/**
 * 近期仓位变化期（用户 2026-12-01 改形态）：**和一级指标同款——一支箭头 + 一枚名字卡**。
 * 原先那颗 3×3 小方点读者认不出来，已删；名字卡不是按钮（点开没有内容，做成按钮就是假控件）。
 */
it('draws the positioning windows as arrows with name cards and lists them in the info panel', async () => {
  // 两个都不在四类箭头的角度上（8°/80°/120°/128°），否则会让位给箭头——那条另有用例。
  const structure = [
    { code: 'evt.quad-witching', day: '2026-11-27', name: '四巫日', daysUntil: 3 },
    { code: 'evt.index-rebalance-quarterly', day: '2026-11-30', name: '指数季度调整', daysUntil: 6 }
  ]
  const { host } = await render({ model: build({ today, metrics, structure }) })
  // ① 小方点没有了。
  expect(host.querySelectorAll('rect.mi-clock__structure-dot')).toHaveLength(0)
  // ② 两支结构日箭头，与四类同一套几何（path 元素、同一个 class 家族）。
  const arrows = [...host.querySelectorAll('path.mi-clock__arrow.is-structure')]
  expect(arrows).toHaveLength(2)
  for (const arrow of arrows) expect(arrow.getAttribute('d')).toMatch(/^M[\d.]+ [\d.]+ L/)
  // ③ 每支配一枚名字卡；它是真按钮（移上去有浮层列当天全部结构日，不是假控件）。
  const names = [...host.querySelectorAll<HTMLButtonElement>('button.mi-clock__structure-name')]
  expect(names.map((node) => node.textContent)).toEqual(['四巫日', '指数季度调整'])
  for (const name of names) {
    expect(name.getAttribute('aria-expanded')).toBe('false')
    expect(name.closest('.mi-clock__structure')?.getAttribute('data-structure-day')).toBeTruthy()
  }
  // ⓘ 里那一节：标题 + 每行「日期 · 名称 · N 天后」。标题不再写 30 天（窗口已改成前 15/后 3）。
  const info = host.querySelector('.mi-clock__info button')!
  await act(async () => (info as HTMLButtonElement).click())
  const text = document.body.textContent ?? ''
  expect(text).toContain('近期仓位变化期')
  expect(text).not.toContain('近 30 天仓位变化期')
  expect(text).toContain('11–27 · 四巫日 · 3 天后')
  expect(text).toContain('11–30 · 指数季度调整 · 6 天后')
})

/**
 * **结构日名字卡的浮层**（用户 2026-12-01）：同一天有三条结构日时，卡上写「四巫日…」，
 * 移上去列出当天全部（名称 · 日期 · N 天后）。四条判据都在这里钉住。
 */
it('lists every structure day of that date in a Popover when the name card opens', async () => {
  const structure = [
    { code: 'evt.index-rebalance-annual', day: '2026-12-18', name: '纳指年度重排', daysUntil: 18 },
    { code: 'evt.quad-witching', day: '2026-12-18', name: '四巫日', daysUntil: 18 },
    { code: 'evt.index-rebalance-quarterly', day: '2026-12-18', name: '指数季度调整', daysUntil: 18 }
  ]
  const { host } = await render({ model: build({ today: '2026-11-30', metrics, structure }) })
  // ① 名字卡：最高优先级那条 + 省略号（不是「四巫日 · 指数季度调整」被截成半截）。
  const name = host.querySelector<HTMLButtonElement>('button.mi-clock__structure-name')!
  expect(name.textContent).toBe('四巫日…')
  // ④ 走的是平台 Popover：它有 `aria-expanded`，点开后浮层出现在同一套 detail 容器里。
  expect(name.getAttribute('aria-expanded')).toBe('false')
  await act(async () => name.click())
  // ② 浮层里三行，各带日期与倒计时，顺序按优先级。
  const rows = [...document.querySelectorAll('.mi-clock__category-detail li')]
    .map((row) => row.textContent?.trim())
    .filter((row): row is string => row !== undefined && row.includes('12–18'))
  expect(rows).toEqual(['四巫日 · 12–18 · 18 天后', '指数季度调整 · 12–18 · 18 天后', '纳指年度重排 · 12–18 · 18 天后'])
})

it('writes just the name, without an ellipsis, on a date holding a single structure day', async () => {
  const { host } = await render({ model: build({ today: '2026-11-30', metrics,
    structure: [{ code: 'evt.black-friday', day: '2026-11-27', name: '黑色星期五', daysUntil: -3 }] }) })
  const name = host.querySelector<HTMLButtonElement>('button.mi-clock__structure-name')!
  // ③ 只有一条：不加省略号。
  expect(name.textContent).toBe('黑色星期五')
  expect(name.textContent).not.toContain('…')
  // 过去的那条：浮层写「3 天前」，不写「天后」。
  await act(async () => name.click())
  expect(document.body.textContent ?? '').toContain('黑色星期五 · 11–27 · 3 天前')
})

/**
 * 中心表盘那几行（用户 2026-12-04）：真机上出现过「共识 [object Object]」，以及大数字档被空态占用。
 *
 * 三条判据：① 任何进中心的数值都走同一个「取显示串」，对象/契约值都不许渲染成 `[object Object]`；
 * ② 中心小字同一档（标签弱色、值正文色，`--font-meta` + `--line-meta`），不折行；
 * ③ 空态不用大数字档，主句不超过四个字、原因在副行。
 */
describe('the centre reads expectations from both sources without printing objects', () => {
  const upcoming = (nextRelease: Record<string, unknown>) => [{
    metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
    nextRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z', ...nextRelease },
    periodDays: 28
  }]

  it('shows the calendar-source consensus when there is no market odds', async () => {
    const { host } = await render({ model: build({ today, now: '2026-12-04T06:00:00.000Z',
      metrics: upcoming({ surveyExpected: '+90K' }) }) })
    const core = host.querySelector('.mi-clock__core')!
    expect(core.textContent).toContain('+90K')
    expect(core.textContent).toContain('预期 · 共识')
    expect(core.textContent).not.toContain('暂无预期')
  })

  it('prints both sources when both exist, each with its own label', async () => {
    const { host } = await render({ model: build({ today, now: '2026-12-04T06:00:00.000Z',
      metrics: upcoming({ expected: '+113K', expectedFromMarket: true, surveyExpected: '+90K' }) }) })
    const core = host.querySelector('.mi-clock__core')!
    expect(core.textContent).toContain('预期 · 盘口')
    expect(core.textContent).toContain('+113K')
    // 第四行**合并成一行**：共识 + 前值（这里没有前值，就只有共识）。
    expect(core.querySelector('.mi-clock__facts')?.textContent).toBe('共识 +90K')
  })

  /** 空态：主句四个字、原因副行、不用大数字档。 */
  it('keeps the empty state short and out of the big-number slot', async () => {
    const { host } = await render({ model: build({ today, now: '2026-12-04T06:00:00.000Z',
      metrics: [{ ...upcoming({})[0], lastRelease: { date: '2026-11-06', at: '2026-11-06T13:30:00.000Z', value: '+29K' } }] as never }) })
    const core = host.querySelector('.mi-clock__core')!
    const sentence = core.querySelector('.mi-clock__sentence')!
    expect(sentence.textContent).toBe('暂无预期')
    expect(sentence.textContent!.length).toBeLessThanOrEqual(4)
    expect(core.querySelector('.mi-clock__value')).toBeNull()
    expect(core.textContent).toContain('盘未开')
    // 空态只有两行：主句 + 原因。
    expect(core.querySelector('.mi-clock__facts')).toBeNull()
  })

  /** 守卫：把对象塞进显示串的位置（真机那次就是这样），文本里不许出现 `[object Object]`。 */
  it('never prints an object into the centre', async () => {
    const { host } = await render({ model: build({ today, now: '2026-12-04T06:00:00.000Z',
      metrics: [{ metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
        nextRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z', expected: { displayValue: '+113K' } as never },
        periodDays: 28 }] }) })
    expect(host.textContent ?? '').not.toContain('[object Object]')
    // 契约值要取出它自己的显示串，不是丢掉整行。
    expect(host.querySelector('.mi-clock__core')?.textContent).toContain('+113K')
  })

  /** 三行小字同一档：断言它们用同一个类，而那个类的字号/行距来自 token（不是自造数字）。 */
  it('gives the small centre rows one type scale from the tokens', () => {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
    const rule = /\.mi-clock__tier \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(rule).toContain('font-size: var(--font-meta)')
    expect(rule).toContain('line-height: var(--line-meta)')
    // 不折行 + 省略号：一行放不下就截，折行会把中心撑出椭圆。
    expect(rule).toContain('white-space: nowrap')
    expect(rule).toContain('text-overflow: ellipsis')
    expect(rule).toMatch(/color: var\(--muted\)/u)
    // 值用正文色（标签弱、值正常），这是「标签与值分开」的另一半。
    expect(css).toMatch(/\.mi-clock__tier b \{[^}]*color: var\(--text\)/u)
  })
})

/**
 * 中心固定四行（界面设计 2026-12-04）：① 名字+药丸 ② 预期来源 ③ 大数字 ④ 共识与前值合并。
 * 真机上曾经是六行（共识、前值各一行），把中心撑出椭圆。
 */
describe('the centre keeps to four rows', () => {
  const metrics: readonly ClockScheduleMetric[] = [{
    metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
    nextRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z', expected: '+113K', expectedFromMarket: true, surveyExpected: '+90K' },
    lastRelease: { date: '2026-11-06', at: '2026-11-06T13:30:00.000Z', value: '+29K' },
    periodDays: 28
  }]

  it('renders exactly the four rows, with consensus and previous merged', async () => {
    const { host } = await render({ model: build({ today: '2026-12-04', now: '2026-12-04T06:00:00.000Z', metrics }) })
    const core = host.querySelector('.mi-clock__core')!
    expect([...core.children].map((child) => child.className)).toEqual([
      'mi-clock__row1', 'mi-clock__label', 'mi-clock__value', 'mi-clock__facts'
    ])
    // 第四行是合并过的：共识在前、前值在后，同一行里。
    expect(core.querySelector('.mi-clock__facts')?.textContent).toBe('共识 +90K · 前值 +29K')
    // 药丸只剩「N 小时后」——「发布」两个字腾出来给名字。
    expect(core.querySelector('.mi-clock__badge')?.textContent).toBe('8 小时后')
    // 名字整名显示（四个字），不再被挤成「新…」。
    expect(core.querySelector('.mi-clock__name')?.textContent).toBe('新增就业')
  })

  /** 名字行给名字留 4 个字的宽度，整行不折（折行会把名字切成两行、中心多长一行）。 */
  it('reserves room for at least four name characters in one line', () => {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
    const name = /\.mi-clock__name \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(name).toContain('min-width: 48px')
    expect(name).toContain('white-space: nowrap')
    const row = /\.mi-clock__row1 \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(row).toContain('min-width: 0')
    // 药丸不许被压缩（它自己 nowrap），也不许换行。
    const badge = /\.mi-clock__badge \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(badge).toContain('white-space: nowrap')
  })
})

/**
 * 中心内容不溢出椭圆（用户 2026-12-04「好丑」里的那条：字要挤出中心了）。
 *
 * 界面设计给的真实边界是刻度内缘 r69；文字层能守的是**每行都被夹在中心宽度里、放不下省略号、
 * 绝不折行**。这里断的是「每一类中心文字都写了这三条」，以及小字同档——真机上真正的溢出量
 * 由界面设计的无头探针量计算值（happy-dom 没有布局，用例量不到像素，不假装量到了）。
 */
describe('every centre line stays inside the ellipse width', () => {
  const CLAMP = /max-width: 100%[^}]*overflow: hidden[^}]*text-overflow: ellipsis[^}]*white-space: nowrap/u

  it('clamps every centre text class with ellipsis and no wrap', () => {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
    for (const className of ['mi-clock__name', 'mi-clock__label', 'mi-clock__value', 'mi-clock__facts', 'mi-clock__sentence', 'mi-clock__sub']) {
      const rule = new RegExp(`\\.${className} \\{([^}]*)\\}`, 'u').exec(css)?.[1] ?? ''
      expect(CLAMP.test(rule.replace(/\n\s*/gu, ' ')), `${className} 少了「夹宽 + 省略 + 不折」`).toBe(true)
    }
  })

  /** 三行小字同档：标签行、第四行（共识·前值）、降级副行取同一组 token，不许各写各的。 */
  it('gives the small centre lines one type scale', () => {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
    for (const className of ['mi-clock__label', 'mi-clock__facts', 'mi-clock__sub']) {
      const rule = new RegExp(`\\.${className} \\{([^}]*)\\}`, 'u').exec(css)?.[1] ?? ''
      expect(rule, `${className} 字号档`).toContain('font-size: var(--font-meta)')
      // 行距按原型四行的 1.2 / 1.25（都是既有行高档内的紧凑值），不再是同一条 `--line-meta`。
      expect(rule, `${className} 行距档`).toMatch(/line-height: 1\.(2|25)/u)
    }
  })

  /** 空态主句用正文档，不许占大数字那一档（判据④）。 */
  it('keeps the empty sentence on the body scale', () => {
    const css = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
    const rule = /\.mi-clock__sentence \{([^}]*)\}/u.exec(css)?.[1] ?? ''
    expect(rule).toContain('font-size: var(--font-body)')
    expect(rule).not.toContain('--font-metric')
  })
})

/**
 * 环上任何记号都必须能被叫出名字（用户 2026-12-04 真机：4 张名字卡、6 个箭头）。
 * 名字卡画不出来时箭头也不画——DOM 上箭头数与名字卡数必须相等，四类与结构日一起算。
 */
it('draws no arrow without a name card, for every mark on the ring', async () => {
  const metrics: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', nextRelease: { date: '2026-11-25', expected: '3.12%' } },
    { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K' } },
    { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09', expected: '89.3%' } },
    { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-10', expected: '3.7%' } }
  ]
  const structure = [
    { day: '2026-11-27', name: '黑色星期五', daysUntil: 3 },
    { day: '2026-12-04', name: '指数季度调整', daysUntil: 10 },
    { day: '2026-12-18', name: '四巫日', daysUntil: 24 }
  ]
  const { host } = await render({ model: build({ today: '2026-11-24', metrics, structure }) })
  const categoryArrows = host.querySelectorAll('path.mi-clock__arrow:not(.is-structure)').length
  const categoryNames = host.querySelectorAll('button.mi-clock__category-name').length
  const structureArrows = host.querySelectorAll('path.mi-clock__arrow.is-structure').length
  const structureNames = host.querySelectorAll('button.mi-clock__structure-name').length
  expect(categoryArrows, '四类：箭头与名字卡一一对应').toBe(categoryNames)
  expect(structureArrows, '结构日：没有名字卡的箭头不许画').toBe(structureNames)
  // 每条箭头都必须有名字可叫：总数相等（防止再出现「箭头比名字多」）。
  expect(categoryArrows + structureArrows).toBe(categoryNames + structureNames)
})

/** 名字卡压进中心（10 天后 6 个字那枚）时，DOM 上连箭头都不许出现——这条是「箭头保留」那个 bug 的判据。 */
it('draws neither arrow nor name when the name card would cover the centre', async () => {
  const { host } = await render({ model: build({ today: '2026-11-24', metrics: [],
    structure: [{ day: '2026-12-04', name: '指数季度调整', daysUntil: 10 }] }) })
  expect(host.querySelectorAll('path.mi-clock__arrow.is-structure')).toHaveLength(0)
  expect(host.querySelectorAll('button.mi-clock__structure-name')).toHaveLength(0)
})

/**
 * 用户 2026-12-04 真机：过去区那枚**非农箭头没有名字卡**。
 * 用户 2026-12-05 否决「排不下就整条不画」：**四类永不让位**——四张名字卡与四个箭头必须都在。
 */
it('always keeps four category arrows with four name cards, however they collide', async () => {
  // 四类同一天在 0° 附近：只有一张名字卡放得下，其余整条不上环。
  const sameDay: readonly ClockScheduleMetric[] = [
    { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', lastRelease: { date: '2026-11-25', value: '3.26%' }, nextRelease: { date: '2026-12-23', expected: '3.0%' }, periodDays: 28 },
    { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', lastRelease: { date: '2026-11-25', value: '3.7%' }, nextRelease: { date: '2026-12-10', expected: '3.2%' }, periodDays: 30 },
    { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', lastRelease: { date: '2026-11-25', value: '+88K' }, nextRelease: { date: '2026-12-04', expected: '+90K' }, periodDays: 28 },
    { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', lastRelease: { date: '2026-11-25', value: '92.9%' }, nextRelease: { date: '2026-12-09', expected: '89.3%' }, periodDays: 42 }
  ]
  const { host } = await render({ model: build({ today: '2026-11-26', metrics: sameDay }) })
  const arrows = host.querySelectorAll('path.mi-clock__arrow:not(.is-structure)').length
  const names = host.querySelectorAll('button.mi-clock__category-name').length
  expect(arrows, '四类箭头数必须等于名字卡数').toBe(names)
  expect(names, '四类同一天发布也要四张名字卡').toBe(4)
  expect(arrows).toBe(4)
})

/**
 * 真机 2026-12-05：非农 19 小时前发布、周期读不出来 → 环上连箭头都没有。
 * DOM 层钉住：过去区必须有它的箭头与名字卡（不是只修模型层）。
 */
it('renders the past arrow and its name when the period is unknown', async () => {
  const metrics: readonly ClockScheduleMetric[] = [{
    metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls',
    lastRelease: { date: '2026-12-04', at: '2026-12-04T13:30:00.000Z', value: '-6K' },
    actualValue: '-6K'
  }]
  const { host } = await render({ model: build({ today: '2026-12-05', now: '2026-12-05T08:09:00.000Z', metrics }) })
  const category = host.querySelector('.mi-clock__category[data-category="payrolls"]')
  expect(category, '非农的名字卡必须在').not.toBeNull()
  expect(category!.querySelector('button.mi-clock__category-name')?.textContent).toBe('非农')
  expect(host.querySelectorAll('path.mi-clock__arrow:not(.is-structure)')).toHaveLength(1)
})
