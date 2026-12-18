// @vitest-environment happy-dom
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardPositioningViewState } from '@capabilities/derivatives/ui'
import { CockpitDrawerSections } from '@capabilities/derivatives/ui'
import { cockpitTestUi } from './cockpitTestUi'
import { derivativesReadRuntime } from '../../../shared/ipc/derivativesReadRuntime'
import {
  cockpitDialGeometry, DIAL_HALF_SPAN_DEG, DIAL_HUB_PX, DIAL_HUB_RATIO, DIAL_NEEDLE_PX, DIAL_NEEDLE_RATIO
} from '@capabilities/derivatives/ui'
const artworkRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-v13-artwork.svg'), 'utf8')
const flowRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-dial-flow.svg'), 'utf8')
const riskRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-dial-risk.svg'), 'utf8')
const remainRaw = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-cockpit-dial-remain.svg'), 'utf8')

/**
 * 抽屉 SVG 与卡面美术层同一个形状（界面设计拒签第 6 条）。
 *
 * 卡面是冻结的美术层，一行不动；所以这条用例**反过来量美术层**：从 `perp-cockpit-v13-artwork.svg`
 * 里把缺口角、弧半径、针长重新算一遍，与 `cockpitDialGeometry` 的常量对账，再看抽屉画出来的
 * 针长与轴盖是不是那三个数的函数。谁改了常量、谁把抽屉的手写数改回去，这条都红。
 */
const ARTWORK = artworkRaw
const MID_CENTRE = { x: 481, y: 327 }

/** 中表 `#c_ticks` 那一段（刻度 + 红区弧都在里面）。 */
function midTicksSegment(): string {
  const start = ARTWORK.indexOf('id="c_ticks"')
  expect(start, '美术层里找不到中表刻度组').toBeGreaterThan(-1)
  return ARTWORK.slice(start, ARTWORK.indexOf('</g>', start))
}

/** 刻度按角度排序，最大空隙就是缺口。 */
function measuredNotch(): Readonly<{ gapDeg: number; spanDeg: number }> {
  const angles: number[] = []
  for (const match of midTicksSegment().matchAll(/<line\b[^>]*>/g)) {
    const attrs = Object.fromEntries([...match[0].matchAll(/\b(x1|x2|y1|y2)="([-\d.]+)"/g)].map((m) => [m[1], Number(m[2])]))
    if (attrs.x1 === undefined || attrs.x2 === undefined || attrs.y1 === undefined || attrs.y2 === undefined) continue
    const a1 = Math.atan2(attrs.y1 - MID_CENTRE.y, attrs.x1 - MID_CENTRE.x) * 180 / Math.PI
    const a2 = Math.atan2(attrs.y2 - MID_CENTRE.y, attrs.x2 - MID_CENTRE.x) * 180 / Math.PI
    const r1 = Math.hypot(attrs.x1 - MID_CENTRE.x, attrs.y1 - MID_CENTRE.y)
    const r2 = Math.hypot(attrs.x2 - MID_CENTRE.x, attrs.y2 - MID_CENTRE.y)
    // 只取径向刻度：两端落在同一半径带里、角度几乎相同。
    if (r1 > 190 && r1 < 240 && r2 > 190 && r2 < 240 && Math.abs(a1 - a2) < 3) angles.push((a1 + a2) / 2)
  }
  expect(angles.length, '一条径向刻度都没量到').toBeGreaterThan(10)
  const sorted = [...new Set(angles.map((value) => Math.round(value * 100) / 100))].sort((left, right) => left - right)
  let gapDeg = 0
  for (let index = 0; index < sorted.length; index += 1) {
    const next = sorted[(index + 1) % sorted.length]!
    const gap = (next - sorted[index]! + 360) % 360
    if (gap > gapDeg) gapDeg = gap
  }
  return { gapDeg, spanDeg: 360 - gapDeg }
}

/** 针图从中心往上的顶端就是针长；刻度外缘就是弧半径。 */
function measuredNeedleAndRadius(): Readonly<{ needleLength: number; radius: number }> {
  const needle = /<image[^>]*perp-needle-cut\.png\}\}"[^>]*y="(-?[\d.]+)"/.exec(ARTWORK)
  expect(needle, '美术层里找不到指针图').not.toBeNull()
  const ticks = midTicksSegment()
  // 弧半径取**众数**：73 条径向刻度的外端全部落在同一个半径上，个把装饰线会落得更远，
  // 取最大值会把它们算进来（界面设计 2026-12-09 的实测口径就是这个众数）。
  const outer = new Map<number, number>()
  for (const match of ticks.matchAll(/<line\b[^>]*>/g)) {
    const attrs = Object.fromEntries([...match[0].matchAll(/\b(x1|x2|y1|y2)="([-\d.]+)"/g)].map((m) => [m[1], Number(m[2])]))
    if (attrs.x1 === undefined || attrs.y1 === undefined) continue
    for (const [x, y] of [[attrs.x1, attrs.y1], [attrs.x2 ?? attrs.x1, attrs.y2 ?? attrs.y1]] as const) {
      const distance = Math.round(Math.hypot(x - MID_CENTRE.x, y - MID_CENTRE.y) * 10) / 10
      outer.set(distance, (outer.get(distance) ?? 0) + 1)
    }
  }
  const radius = [...outer.entries()].sort((left, right) => right[1] - left[1])[0]![0]
  return { needleLength: Math.abs(Number(needle![1])), radius }
}

const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer
const POSITIONING_TEXT = productText['zh-CN'].pages.intelligence.portal.dashboard.positioning
const at = (minutesAgo: number) => new Date(Date.UTC(2026, 11, 9, 2, 0) - minutesAgo * 60_000).toISOString()

const series = Array.from({ length: 97 }, (_, index) => ({ observedAt: at((96 - index) * 15), notionalUsd: index === 0 ? 3e9 : 3.09e9 }))
const positioning: DashboardPositioningViewState = {
  state: 'available', window: '24h', btc: series, eth: series, hints: [], hiddenHits: 0,
  signal: { state: 'hidden' }, onReload: () => undefined
}

const roots: ReturnType<typeof createRoot>[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
})

describe('三只表的形状：抽屉 == 常量 == 卡面美术层实测', () => {
  it('缺口角与弧跨度：美术层量出 90 / 270，与常量一致', () => {
    const { gapDeg, spanDeg } = measuredNotch()
    // 刻度按 3.75° 一分档，缺口两端那两条刻度的角度各带不到一档的取整误差，所以放到 ±2°。
    expect(Math.abs(gapDeg - cockpitDialGeometry.notchAngleDeg)).toBeLessThanOrEqual(2)
    expect(Math.abs(spanDeg - cockpitDialGeometry.arcSpanDeg)).toBeLessThanOrEqual(2)
    expect(DIAL_HALF_SPAN_DEG).toBe(cockpitDialGeometry.arcSpanDeg / 2)
  })

  /**
   * 线宽（2026-12-09 Chief 拍板，用户报「刻度不够」）：1.1 → 2.2、2.2 → 3、内圈弧 3 → 4。
   * 换算到卡面 CSS 像素分别是 0.35 → 0.69、0.69 → 0.94、0.94 → 1.26——1x 屏上细刻度原来等于没有。
   * 红带不在此列：半径、26 宽、28% 透明度都不许动，这条把两头一起钉住。
   */
  it('中表刻度线宽按 1x 可读加粗，红带仍是 26 宽 / 28%', () => {
    const ticks = artworkRaw.slice(artworkRaw.indexOf('id="c_ticks"'), artworkRaw.indexOf('id="c_ghost"'))
    // 青刻度：细 45 条、主 9 条。
    expect(ticks, '细刻度没有加粗').not.toContain('stroke-width="1.1"')
    // 红刻度：细 15 条、主 4 条，一起加粗（1.4 → 2.2、2.6 → 3）。
    expect(ticks, '红色细刻度没有加粗').not.toContain('stroke-width="1.4"')
    expect(ticks, '红色主刻度没有加粗').not.toContain('stroke-width="2.6"')
    expect(ticks.split('stroke-width="2.2"').length - 1).toBe(60)
    expect(ticks.split('stroke-width="3"').length - 1).toBe(13)
    // 红带：一条 26 宽、28% 透明，半径与线宽都不许跟着刻度一起变。
    expect(ticks.split('stroke-width="26"').length - 1).toBe(1)
    expect(ticks).toContain('stroke-width="26" opacity=".28"')
    const inner = artworkRaw.slice(artworkRaw.indexOf('id="c_innerGlow"'))
    expect(inner.slice(0, inner.indexOf('<g id=', 10)), '内圈弧没有加粗').not.toContain('stroke-width="3"')
  })

  /**
   * 表盘底图上的 FEAR / GOOD（2026-12-09 Chief 拍板隐藏）。
   *
   * 这两个词是旧情绪量表留下来的，印在 `perp-flow-face.png` 这张位图里（不是 SVG 文字，
   * 用 `display:none` 藏不掉），含义也和「钱在怎么动」对不上。已按像素抹掉：只改字与它下面
   * 那圈暗影，圈外 0 像素变动。这一条把图钉住——谁把原图换回来、或者换了一张带字的底图，立刻红。
   */
  /**
   * 上下两张卡的内容左缘要对齐（用户 2026-12-09：上图 x≈20、驾驶舱 x≈55，差 35px）。
   * 美术层里最靠左的内容自带 x=21 的留白；卡根给 12 内距（与其它卡的卡名左缘同一条线），
   * 美术层再用 −12 抵消，SVG 仍从卡边画起、宽度仍是卡宽——两张卡的内容左缘由此对上，
   * 卡头也不再贴卡边。
   */
  it('卡根 12 内距，美术层 −12 抵消：内容左缘由美术层 x=21 照旧提供', () => {
    const css = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/cockpitCard.css'), 'utf8')
    const card = css.slice(css.indexOf('.mi-cockpit-card {'))
    expect(card.slice(0, card.indexOf('.mi-cockpit-card__artwork {'))).toContain('padding: 12px')
    // 美术层抵消这条内距：少写它，SVG 会被两侧各挤 12，卡面几何跟着变。
    expect(css).toContain('.mi-cockpit-card__artwork { margin-inline: -12px; }')
    // 美术层里最靠左的内容就是那个头像（x=21）：它仍在卡边 + 21，不受卡根内距影响。
    expect(artworkRaw).toContain('x="21" y="19" width="18" height="18"')
  })

  it('表盘底图已抹掉 FEAR / GOOD：内容哈希钉住，换回原图就红', () => {
    const face = readFileSync(resolve(process.cwd(), 'capabilities/derivatives/ui/cockpit/assets/perp-flow-face.png'))
    expect(createHash('sha256').update(face).digest('hex'))
      .toBe('a879ddebab044f18a2209c5b58a4821ba2606b1f5efff4601f67c7df05868c1b')
  })

  it('弧半径与针长：美术层量出的数就是常量里那两个，比例也一致', () => {
    const { needleLength, radius } = measuredNeedleAndRadius()
    expect(radius).toBeCloseTo(cockpitDialGeometry.artworkRadius, 0)
    expect(needleLength).toBeCloseTo(cockpitDialGeometry.artworkNeedleLength, 1)
    expect(DIAL_NEEDLE_RATIO).toBeCloseTo(needleLength / radius, 4)
    expect(DIAL_HUB_RATIO).toBeCloseTo(cockpitDialGeometry.artworkHubRadius / radius, 4)
  })

  it('抽屉的表体就是卡面美术层那三段（同一份槽位与几何，不另画一套）', async () => {
    // 三只表的表体从卡面美术层逐字节抽出：这一条守着「抽屉没有偷偷自己画弧」。
    expect(flowRaw).toContain('<g transform="translate(-4.9,77.4) scale(0.32)">')
    expect(flowRaw).toContain('id="f_needleG"')
    expect(riskRaw).toContain('<g id="midDial" transform="translate(199.6,27.2) scale(0.40)">')
    expect(riskRaw).toContain('id="c_rot1"')
    expect(riskRaw).toContain('id="c_rot2"')
    expect(remainRaw).toContain('<g transform="translate(481.1,77.4) scale(0.32)">')
    expect(remainRaw).toContain('id="o_rot"')
    // 三段的外链切图与卡面是同一批占位符，替换漏一处就是一张破表。
    expect(flowRaw).toContain('{{ASSET:perp-flow-face.png}}')
    expect(riskRaw).toContain('{{ASSET:perp-ring-v3.png}}')
    expect(remainRaw).toContain('{{ASSET:perp-flow-face.png}}')
    expect(DIAL_NEEDLE_PX).toBeCloseTo(cockpitDialGeometry.radiusPx * DIAL_NEEDLE_RATIO, 1)
    expect(DIAL_HUB_PX).toBeCloseTo(cockpitDialGeometry.radiusPx * DIAL_HUB_RATIO, 1)

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        ui: cockpitTestUi(), readRuntime: derivativesReadRuntime,
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined,
        positioningText: POSITIONING_TEXT, positioning
      }) }))
    })
    const bodies = host.querySelectorAll('[data-cockpit-slot="dials"] [data-dial-body]')
    expect(bodies).toHaveLength(3)
    for (const body of bodies) expect(body.querySelector('svg')).not.toBeNull()
  })
})
