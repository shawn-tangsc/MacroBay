import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  buildClockCardModel, clockArrowGeometry, clockCardCenter, clockCardGeometry, type ClockScheduleMetric
} from './clockCardModel'
import { clockFlowPath, clockFlowWedges, clockTickLines } from './clockCardSvg'

/**
 * 用户 2026-12-08 拍板的原型（A 版）搬进应用后的守卫。
 *
 * 三条口径：**底图原样**（只等比缩放）、**自绘层只有内圈细刻度与流光两样**、
 * **我们自己不画任何圆点**。下面逐条钉住，改一个数就该红。
 */
const ASSET = 'products/market-intelligence/desktop/pages/intelligence/assets/clock-rim.webp'
/**
 * 随仓库发布的底图：由用户原图（sha256 `5b69d962…`）用
 * `cwebp -Z 535 <原图> -o clock-rim.webp` 生成——**只等比缩放，未改色、未裁切**（30.9KB）。
 * 谁再对这张图做任何处理，这个哈希就变了，用例立刻红。
 */
const SHIPPED_SHA256 = '075ff75a59984ba999dfbfa9a2b6a7b29ec6c3ff49eeff72a4c67a4d6a84a381'
const CSS = readFileSync('products/market-intelligence/desktop/pages/intelligence/clockCard.css', 'utf8')
const CARD = readFileSync('products/market-intelligence/desktop/pages/intelligence/ClockCard.tsx', 'utf8')

describe('the rim is the user’s image, only scaled', () => {
  it('ships the scaled cut unchanged', () => {
    const bytes = readFileSync(ASSET)
    expect(createHash('sha256').update(bytes).digest('hex'), '底图被改过（去色/调色/裁切都不行）')
      .toBe(SHIPPED_SHA256)
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF')
    expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP')
    // 预算内（同目录其它素材 27–77KB）。
    expect(bytes.byteLength).toBeLessThan(60 * 1024)
  })

  /** 底图定位要扣掉卡片 1px 边框，否则两套圆心差 (1,1)，自绘那圈看起来偏左上。 */
  it('offsets the rim by the border so both centres sit on (126,124)', () => {
    expect(clockCardGeometry.rim.left).toBe(-8.7)
    expect(clockCardGeometry.rim.top).toBe(-10.7)
    expect(clockCardGeometry.rim.displaySize).toBeCloseTo(267.4, 6)
    expect(clockCardCenter.cardX).toBe(126)
    expect(clockCardCenter.cardY).toBe(124)
    // 自绘层覆盖整卡：SVG 坐标与卡片坐标是同一个圆心（不许再出现第二套）。
    expect(clockCardCenter.svgX).toBe(clockCardCenter.cardX)
    expect(clockCardCenter.svgY).toBe(clockCardCenter.cardY)
    const rimRule = /^\.mi-clock__rim \{([^}]*)\}/mu.exec(CSS)?.[1] ?? ''
    expect(rimRule).toContain('left: -8.7px')
    expect(rimRule).toContain('top: -10.7px')
    // 底图不带滤镜，浅色主题也**不铺**它（用户 2026-12：反相去色后是「被反相过的深色照片」）。
    expect(rimRule).not.toContain('filter')
    expect(CSS, '浅色主题不该再给底图加反相滤镜').not.toContain('filter: invert(1) grayscale(1)')
    expect(CSS).toMatch(/:root\[data-theme='light'\] \.mi-clock__rim \{ display: none; \}/u)
  })
})

/**
 * 外圈只有一层（用户 2026-12 定）：暗色铺图、浅色不铺图改画 1px 发丝线。
 * 两条规则互为反面，改一条不改另一条就会同时出现两层或一层也没有。
 */
describe('the light theme draws the hairline instead of the photo', () => {
  it('keeps the hairline at r101 and paints it only in the light theme', () => {
    expect(clockCardGeometry.hairline).toEqual({ radius: 101, strokeWidth: 1, opacity: 0.9 })
    // 暗色：图在（上面那条已断），发丝线收起。
    expect(CSS).toMatch(/\.mi-clock__svg \.mi-clock__ring \{[^}]*display: none/u)
    // 浅色：发丝线现形。改回「暗色也画」或删掉这条 → 红。
    expect(CSS).toMatch(/:root\[data-theme='light'\] \.mi-clock__svg \.mi-clock__ring \{ display: inline; \}/u)
    // 组件只画这一次，半径/线宽/透明度都从这里取，不写第二个数。
    expect(CARD).toContain('className="mi-clock__ring"')
    expect(CARD).toContain('r={clockCardGeometry.hairline.radius}')
    expect(CARD).toContain('strokeWidth={clockCardGeometry.hairline.strokeWidth}')
    // 卡片自己的 1px 描边要留着：去填充之后，浅色没有底图，靠它和发丝线成组。
    expect(CSS).toMatch(/^\.mi-clock \{[^}]*border: 1px solid var\(--border\)/mu)
  })
})

describe('the layers we draw ourselves', () => {
  it('draws the inner tick marks every 15°, skipping the 8 o’clock gap', () => {
    expect(clockCardGeometry.innerTicks).toMatchObject({ inner: 76, outer: 80.5, stepDegrees: 15, skipDegrees: 240 })
    const lines = clockTickLines()
    expect(lines).toHaveLength(23)
    expect(lines.map((line) => line.angle)).not.toContain(240)
    for (const line of lines) {
      for (const [x, y] of [[line.x1, line.y1], [line.x2, line.y2]] as const) {
        const radius = Math.hypot(x - 126, y - 124)
        expect([76, 80.5].some((value) => Math.abs(radius - value) <= 0.01), `${line.angle}° 的刻度不在 76–80.5 上`).toBe(true)
      }
    }
  })

  /** 硬边仍在 81.3–83.3；柔光层允许外溢到 80.5–85.0（只有它压到图上）。 */
  it('keeps the flow highlight between the ticks and the arc', () => {
    expect(clockCardGeometry.flow.radius).toBe(82.3)
    expect(clockCardGeometry.flowLine).toEqual({ inner: 81.3, outer: 83.3 })
    expect(clockCardGeometry.flowLine.outer).toBeLessThan(clockCardGeometry.rim.arc.inner)
    // 柔光层：blur 2.5、opacity .35、80.5–85.0（外溢只此一层，且不越过 85.0）。
    expect(clockCardGeometry.flowGlow).toEqual({ inner: 80.5, outer: 85, blur: 2.5, opacity: 0.35 })
    expect(clockCardGeometry.flowLine.inner).toBeGreaterThan(clockCardGeometry.innerTicks.outer)
    const path = clockFlowPath()
    for (const [, x, y] of path.matchAll(/[ML] (-?[\d.]+) (-?[\d.]+)/gu)) {
      const radius = Math.hypot(Number(x) - 126, Number(y) - 124)
      expect(radius).toBeCloseTo(82.3, 1)
    }
    // 头端亮芯：在流光色里混白，只占头端 10°。
    expect(clockCardGeometry.flow.headCoreDegrees).toBe(10)
    expect(CSS).toContain('.mi-clock__flow-head-core { fill: color-mix(in srgb, var(--mi-clock-flow) 78%, #fff); }')
    // 8 秒一圈；减弱动效时停转但仍可见（不是 display:none）。
    expect(CSS).toMatch(/\.mi-clock__flow-spin \{[^}]*animation: mi-clock-flow-spin 8s linear infinite/u)
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.mi-clock__flow-spin \{ animation: none; \} \}/u)
  })

  /** 我们自己**不画任何圆点**（底部那颗按钮也不需要）。 */
  it('draws no status dot of its own', () => {
    // 只有流光头部那团柔光可以是一个 `<circle>`；「现在」点与断口点都不许回来。
    expect(CARD).not.toContain('mi-clock__nowmark')
    expect(CARD).not.toContain('mi-clock__zoneend')
    expect(CARD).toContain('mi-clock__flow-head')
    for (const gone of ['.mi-clock__nowmark', '.mi-clock__zoneend', '.mi-clock__band']) {
      expect(CSS, `${gone} 该删了`).not.toContain(gone)
    }
  })

  it('draws the arrows as small triangles inside the arc', () => {
    expect(clockArrowGeometry.tipRadius).toBe(80.5)
    expect(clockArrowGeometry.baseRadius).toBe(72.5)
    expect(clockArrowGeometry.tipRadius).toBeLessThan(clockCardGeometry.rim.arc.inner)
    // 箭头与光字牌都在内孔里，光字牌压金属带（100–116）。
    expect(clockArrowGeometry.nameRadius).toBe(108)
    expect(clockCardGeometry.name.height).toBe(16)
  })
})

/** 光字牌：四类各自描边色、玻璃底、文字仍是 `--text` 那一族（不是类别色）。 */
describe('the glass name plates', () => {
  it('takes its border colour from the category and its text from the card text token', () => {
    for (const [category, token] of [
      ['rate', '--mi-clock-cat-rate'], ['cpi', '--mi-clock-cat-cpi'],
      ['payrolls', '--mi-clock-cat-payrolls'], ['pce', '--mi-clock-cat-pce']
    ] as const) {
      expect(CSS).toMatch(new RegExp(`\\.mi-clock__category\\[data-category='${category}'\\] \\.mi-clock__category-name \\{ border-color: var\\(${token.replace(/[()]/gu, '\\$&')}\\)`, 'u'))
    }
    const rule = /\.mi-clock__category-name \{([^}]*)\}/u.exec(CSS)?.[1] ?? ''
    expect(rule).toContain('height: 16px')
    expect(rule).toContain('border-radius: 7px')
    expect(rule).toContain('font-weight: 600')
    expect(rule).toContain('letter-spacing: .02em')
    // 玻璃底：两层渐变 + 内阴影，不靠 backdrop-filter（15px 上不划算）。
    expect(rule).toContain('linear-gradient(180deg')
    expect(rule).not.toContain('backdrop-filter')
  })
})

/** 光字牌外移到金属带：中心 r108，两两不重叠。 */
describe('name plates sit on the metal band', () => {
  it('places every plate at r108 without overlapping', () => {
    const metrics: readonly ClockScheduleMetric[] = [
      { metricKey: 'US.CORE_PCE.YOY', nameKey: 'corePceYoy', nextRelease: { date: '2026-11-25', expected: '3.12%' } },
      { metricKey: 'US.NONFARM.SA.CHANGE', nameKey: 'nonfarmPayrolls', nextRelease: { date: '2026-12-04', expected: '+88K' } },
      { metricKey: 'US.TARGET_RATE.DECISION', nameKey: 'policyRate', nextRelease: { date: '2026-12-09', expected: '89.3%' } },
      { metricKey: 'US.CPI.NSA.YOY', nameKey: 'cpiYoy', nextRelease: { date: '2026-12-10', expected: '3.7%' } }
    ]
    const model = buildClockCardModel({ today: '2026-11-24', names: {}, categoryNames: {
      rate: '利率', cpi: 'CPI', payrolls: '非农', pce: 'PCE' }, metrics })
    const boxes = model.arrows.flatMap((arrow) => arrow.name === undefined ? [] : [arrow.name])
    expect(boxes).toHaveLength(4)
    for (const box of boxes) {
      const radius = Math.hypot(box.x - 126, box.y - 124)
      expect(radius, '卡中心不在 r108').toBeCloseTo(108, 0)
    }
  })
})

/** 辉光层存在且 blur ≥2：去掉辉光（只剩 2px 芯线）即红。 */
describe('the flow throws a soft halo', () => {
  it('renders a second, blurred layer on a wider band', () => {
    expect(CARD).toContain('mi-clock__flow-glow')
    expect(CARD).toContain('stdDeviation={clockCardGeometry.flowGlow.blur}')
    expect(clockCardGeometry.flowGlow.blur).toBeGreaterThanOrEqual(2)
    expect(CSS).toMatch(/\.mi-clock__flow-glow \{[^}]*opacity: \.35/u)
    // 硬边那一层仍是 81.3–83.3（`clockFlowRingMaskPath()` 的默认参数就是它）。
    expect(clockCardGeometry.flowLine).toEqual({ inner: 81.3, outer: 83.3 })
  })
})

/**
 * 流光的结构判据（用户 2026-12：mask 下面是一个渐变扇形）。
 *
 * 关键可红点：扇形**画到 84.3**（比环带外缘 83.3 更外），全靠 mask 裁回 81.3–83.3；
 * 所以「把 mask 去掉」不是审美问题，是光会直接糊到图弧上——这条断言会立刻红。
 */
describe('the flow is a wedge seen through the ring mask', () => {
  it('crops the wedge with the ring mask and leaves 1.0px to the arc', () => {
    const ring = clockCardGeometry.flowLine
    expect(ring).toEqual({ inner: 81.3, outer: 83.3 })
    expect(clockCardGeometry.rim.arc.inner - ring.outer).toBeCloseTo(1.0, 6)
    // 组件里那两处 mask 必须都在：硬边一层、柔光一层。
    expect(CARD).toContain('mask="url(#miClockFlowMask)"')
    expect(CARD).toContain('mask="url(#miClockFlowGlowMask)"')
    // 楔片半径 > 环带外缘：没有 mask 就会溢出（这就是「去掉 mask 该红」的判据）。
    const wedges = clockFlowWedges()
    expect(wedges.length).toBeGreaterThan(0)
    const farthest = Math.max(...wedges.flatMap((wedge) => [...wedge.d.matchAll(/-?[\d.]+ -?[\d.]+/gu)].map(([pair]) => {
      const [x, y] = pair.split(' ').map(Number)
      return Math.hypot((x ?? 0) - 126, (y ?? 0) - 124)
    })))
    expect(farthest).toBeGreaterThan(ring.outer)
  })
})
