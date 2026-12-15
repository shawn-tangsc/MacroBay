// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { productText } from '../../../shared/i18n/productText'
import type { DashboardFearGreedState } from '../../../pages/intelligence/dashboardFearGreedModel'
import { SentimentGauge } from './SentimentGauge'
import { CHART_PALETTE_FIXTURE } from './defensivePremiumChartPalette.fixture'
import { CHART_FONTS_FALLBACK } from './defensivePremiumChartOptions'
import { CHART_HEIGHT } from './DefensivePremiumCharts'
import { dialNeedleRotationDeg, dialValueAngleDeg } from '../../../../contracts/cockpitDialScale'
import { fearGreedDialGeometry, fearGreedDialScale } from './fearGreedDialScale'

/**
 * 仪表那一列：只回答「落在哪一档」。
 *
 * 读数里的分数在盘里（画布内容）；档位词在**图下那一行**（用户 2026-11-24：三个名字一起下移，
 * 与两侧格名同一行、行高 22），所以画布仍占满 168、与两侧走势图等高居中。图本身是装饰（aria-hidden）。
 * 日期、状态词、三个区间标签都不在这里——日期归恐惧贪婪格。
 */
const text = productText['zh-CN'].pages.intelligence.portal.dashboard
const buckets = text.fearGreed.buckets
const observedAt = '2026-08-04T10:00:00.000Z'
const available: DashboardFearGreedState = { state: 'available', score: 22, bucket: 'extreme-fear', observedAt }
const openSources = { sourceLabel: '恐惧与贪婪', onOpenSources: () => undefined }
let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function render(state: DashboardFearGreedState, cellOff?: typeof openSources): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(createElement(SentimentGauge, {
    state, titleId: 'mi-defensive-premium-fear-greed-heading', bucketLabels: buckets,
    ...(cellOff ? { cellOff } : {})
  })))
  await act(async () => { await Promise.resolve() })
  return container.querySelector<HTMLElement>('[data-sentiment-gauge]')!
}

describe('the gauge column', () => {
  it('anchors the reading block to the figure box bottom, and keeps 6 of air below the arc', () => {
    // 用户 2026-12-09：三列内容底要在同一条线上。左右两条曲线撑满到图位底，
    // 所以这一组也从底往上放（CSS `bottom: 0`），不再从弧底算一个 top。
    return render(available).then((gauge) => {
      const reading = gauge.querySelector('[data-dial-reading]') as HTMLElement
      expect(reading).not.toBeNull()
      // ① 不再有内联 top——它曾经漏传导致整组跳到图位顶部。
      expect(reading.style.top).toBe('')
      // ② 两条一起钉：底对齐发生在 CSS 上，且「弧底到这一组」的间隙仍 ≥ 6。
      //    只断 bottom 会让人为了对齐把数字顶回弧口；只断间隙又会放过「不按底对齐」。
      const g = fearGreedDialGeometry
      const arcBottom = g.arcTop + g.arcHeight
      const gap = g.chartHeight - g.readingHeight - arcBottom
      expect(gap).toBeGreaterThanOrEqual(g.readingMinimumGap)
      // ③ 组必须落在图位里（底对齐之后不许溢出）。
      expect(g.readingHeight).toBeLessThanOrEqual(g.chartHeight - arcBottom)
    })
  })

  it('puts the bucket word right under the score, as one group inside the figure box (user 2026-12-08)', async () => {
    const gauge = await render(available)
    // 分数与档位词是一组：数字在上、词紧贴其下一行（用户 2026-12-08 把词从弧上方挪到这里），
    // 组在 168 图位之内；中列图下没有那一行，所以列高就是 168。
    const word = gauge.querySelector('[data-gauge-reading]')!
    const group = word.closest('[data-dial-reading]')!
    expect(group).not.toBeNull()
    // DOM 顺序：数字在词之前——读屏念「22 极度恐惧」，不是「极度恐惧 22」。
    const score = group.querySelector('[data-dial-score]')!
    expect(score.textContent).toBe('22')
    expect(score.compareDocumentPosition(word) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 全卡只出现一次档位词（弧上方那一处已撤）。
    expect(gauge.querySelectorAll('[data-gauge-reading]')).toHaveLength(1)
    expect(word.closest('.mi-defensive-premium__chart-slot')).not.toBeNull()
    expect(gauge.querySelector('.mi-defensive-premium__col-foot')).toBeNull()
    expect(word.textContent).toBe(buckets['extreme-fear'])
    expect(word.closest('[data-dial-art]')?.getAttribute('data-gauge-bucket-text')).toBe('extreme-fear')
    expect(word.getAttribute('aria-label')).toBe(`22 ${buckets['extreme-fear']}`)
    // 画布里的文本只有三样：0/50/100 三个刻度值、分数、档位词——没有一句说明文案。
    expect(gauge.querySelector('[data-dial-score]')?.textContent).toBe('22')
    expect(gauge.querySelector('[data-chart="gauge"]')?.textContent)
      .toBe(`05010022${buckets['extreme-fear']}`)
    // 这一列也没有读数行（用户 2026-11-22 删掉整条读数行）：DOM 里不留空节点。
    expect(gauge.querySelector('.mi-defensive-premium__reading')).toBeNull()
    // 三张切图都是装饰：读屏念的是头栏那一句，不是图；图本身不出 svg（换皮后是位图）。
    const chart = gauge.querySelector('[data-chart="gauge"]')!
    const images = [...chart.querySelectorAll('img')]
    expect(images.length).toBeGreaterThanOrEqual(2)
    for (const image of images) expect(image.getAttribute('aria-hidden')).toBe('true')
    expect(chart.hasAttribute('role')).toBe(false)
  })

  it('keeps the column free of dates, band markers and controls', async () => {
    const states: DashboardFearGreedState[] = [
      available,
      { state: 'stale', score: 40, bucket: 'neutral', observedAt },
      { state: 'loading' }, { state: 'empty' }, { state: 'unavailable' }
    ]
    for (const state of states) {
      for (const cellOff of [undefined, openSources]) {
        const gauge = await render(state, cellOff)
        expect(gauge.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/)
        expect(gauge.textContent).not.toContain(text.sentiment.observedAt)
        expect(gauge.querySelector('button')).toBeNull()
        expect(gauge.querySelector('[data-sentiment-state]')).toBeNull()
      }
    }
  })

  it('draws the arcs in every state and drops the reading when the cell is switched off (AC-15)', async () => {
    for (const state of [{ state: 'empty' } as const, { state: 'unavailable' } as const, { state: 'loading' } as const]) {
      const gauge = await render(state)
      // 弧照画（图一直在），但没有读数。
      expect(gauge.querySelector('[data-chart="gauge"]')).not.toBeNull()
      // 没有读数时整行不渲染（不是一行空字）。
      expect(gauge.querySelector('[data-gauge-reading]')).toBeNull()
    }
    // 被关掉时连旧读数也不画：档位词不出现，弧还在。
    const off = await render(available, openSources)
    expect(off.querySelector('[data-gauge-reading]')).toBeNull()
    expect(off.querySelector('[data-chart="gauge"]')).not.toBeNull()
  })

  it('announces nothing while waiting: the card allows one role=status, in the other column', async () => {
    const gauge = await render({ state: 'loading' })
    expect(gauge.querySelector('.loading-spinner')).not.toBeNull()
    expect(gauge.querySelectorAll('[role="status"]')).toHaveLength(0)
    expect(gauge.querySelector('[aria-live]')).toBeNull()
  })

  it('points the needle from the calibrated scale: 0 and 6 on the fear side, 50 up, 100 on the greed side', () => {
    // 角度不是目测的半圆：标定值来自切图实测（弧 −19.5°…197.5°，跨度 217°），写在
    // `fearGreedDialScale` 里一处；这里只钉它算出来的三个数，改标定就必须改这里。
    // 0 分 → 252.5°（左偏下）；50 分 → 1°（几乎正上）；100 分 → 109.5°（右偏下）。
    expect(dialNeedleRotationDeg(fearGreedDialScale, 0)).toBe(252.5)
    expect(dialNeedleRotationDeg(fearGreedDialScale, 50)).toBe(1)
    expect(dialNeedleRotationDeg(fearGreedDialScale, 100)).toBe(109.5)
    // 用户点名的护栏：6 分必须落在极恐一侧，不许出现「6 分指在中间」。
    const six = dialNeedleRotationDeg(fearGreedDialScale, 6)
    expect(six).toBeGreaterThan(252.5)
    expect(six).toBeLessThan(270)
  })

  it('draws the arc always, and the needle and score only when there is a reading', async () => {
    const withReading = await render(available)
    expect(withReading.querySelector('.mi-defensive-premium__dial-arc')).not.toBeNull()
    expect(withReading.querySelector('[data-dial-needle]')).not.toBeNull()
    expect(withReading.querySelector('[data-dial-score]')?.textContent).toBe('22')

    // 读不到：弧照画，针、旋钮、分数全无——针指向一个不存在的分数比不画更糟。
    const blind = await render({ state: 'unavailable' })
    expect(blind.querySelector('.mi-defensive-premium__dial-arc')).not.toBeNull()
    expect(blind.querySelector('[data-dial-needle]')).toBeNull()
    expect(blind.querySelector('[data-dial-score]')).toBeNull()
  })

  it('draws the tick ring from the same scale as the needle: 21 minor, 5 major, 9 inner', () => {
    // 刻度不许是第二套角度：条数在这里钉死，位置由 `dialValueAngleDeg` 算——把标定值改了刻度会跟着动，
    // 写死一份角度就红。内圈那圈断续光环单独计（9 条，比外圈稀）。
    return render(available).then((gauge) => {
      const ring = gauge.querySelector('.mi-defensive-premium__dial-ticks')!
      expect(ring.getAttribute('aria-hidden')).toBe('true')
      expect(ring.querySelectorAll('[data-dial-tick="minor"]')).toHaveLength(16)
      expect(ring.querySelectorAll('[data-dial-tick="major"]')).toHaveLength(5)
      expect(ring.querySelectorAll('.mi-defensive-premium__dial-tick--inner')).toHaveLength(9)
      // 主刻度更长：内半径更靠里（50 < 52），长度差一眼分得开。
      const major = ring.querySelector('[data-dial-tick="major"]')!
      const minor = ring.querySelector('[data-dial-tick="minor"]')!
      const length = (line: Element): number => Math.hypot(
        Number(line.getAttribute('x2')) - Number(line.getAttribute('x1')),
        Number(line.getAttribute('y2')) - Number(line.getAttribute('y1'))
      )
      expect(length(major)).toBeGreaterThan(length(minor))
      // 0 / 50 / 100 三个数字在环里，且它们的位置就是那个角度算出来的点——不是另写一份。
      const labels = [...ring.querySelectorAll('[data-dial-tick-value]')]
      expect(labels.map(label => label.getAttribute('data-dial-tick-value'))).toEqual(['0', '50', '100'])
      // 三个数字的坐标必须是 `tickLabelRadius` 那个半径算出来的点——改半径（比如挪回 38）
      // 而忘了改这里就红；同时钉住「比内圈光环更靠外、比刻度环更靠里」这条几何关系。
      const toRadians = (value: number): number => (dialValueAngleDeg(fearGreedDialScale, value) * Math.PI) / 180
      for (const label of labels) {
        const value = Number(label.getAttribute('data-dial-tick-value'))
        const radians = toRadians(value)
        expect(Number(label.getAttribute('x')))
          .toBeCloseTo(fearGreedDialGeometry.centerX + fearGreedDialGeometry.tickLabelRadius * Math.cos(radians), 6)
        expect(Number(label.getAttribute('y')))
          .toBeCloseTo(fearGreedDialGeometry.centerY + fearGreedDialGeometry.tickLabelRadius * Math.sin(radians), 6)
      }
      expect(fearGreedDialGeometry.tickLabelRadius).toBeGreaterThan(fearGreedDialGeometry.innerTickOuter)
      expect(fearGreedDialGeometry.tickLabelRadius).toBeLessThan(fearGreedDialGeometry.majorTickInner)
      // 读不到：环照画，针与分数都不在。
    })
  })

  it('keeps a slow radar sweep under the tick ring, and stops it when motion is reduced', () => {
    // 用户 2026-12-08：刻度底下要有一圈慢扫的光。三条都钉在样式上，不靠注释：
    // 存在且 aria-hidden、周期 18s、减弱动效的媒体查询真的把动画停掉。
    return render(available).then((gauge) => {
      const sweep = gauge.querySelector('[data-dial-sweep]')!
      expect(sweep).not.toBeNull()
      expect(sweep.getAttribute('aria-hidden')).toBe('true')
      // 扫描层在刻度**下面**：DOM 顺序在刻度环之前。
      const ring = gauge.querySelector('.mi-defensive-premium__dial-ticks')!
      expect(sweep.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }).then(() => {
      // 周期与减动效只能从样式表读（happy-dom 不跑动画）：改成 12s、或删掉减动效那条，这里就红。
      const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'), 'utf8')
      // 2026-12-09（界面设计定）：从「18s 无限扫」改成「读数变了播一次 900ms、播完停在指针那一格」。
      expect(css).toContain('animation: mi-defensive-premium-dial-sweep 900ms linear 1')
      expect(css).not.toContain('mi-defensive-premium-dial-sweep 18s')
      // 背光 + SVG 遮罩（用户 2026-12-08 否掉「上面罩一层转盘」）：窗口绕弧心转，
      // 软边靠 blur，不再靠 mix-blend-mode 提亮。
      expect(css).toContain('transform-box: view-box')
      expect(css).toContain('transform-origin: 92.2px 114.2px')
      // blur 挪到**不动的外层**：同一个元素上既转又模糊，每帧都要重新栅格化。
      expect(css).toContain('.mi-defensive-premium__dial-glow-static {\n  filter: blur(6px);')
      expect(sweepRuleOf(css)).not.toContain('filter: blur(')
      // 只断这一层没有靠混合模式提亮（文件里别处还有 mix-blend-mode，不能全文断言）。
      const sweepRule = css.slice(css.indexOf('.mi-defensive-premium__dial-sweep-window {')).split('}')[0]!
      expect(sweepRule).not.toContain('mix-blend-mode')
      expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.mi-defensive-premium__dial-sweep-window \{ animation: none; \}/)
    })
  })

  it('lights the ring from underneath through an SVG mask window, not by covering it', () => {
    // 用户 2026-12-08：「应该是用 svg 的 mask 从底部透出来的」。判据四条：
    // ① 背光圆引用一个真实存在的 `<mask>`；② 遮罩里是那个扇形窗口；③ 背光在刻度环之前；
    // ④ 这一层没有新增底色块（用户已经否过一次方块）。
    return render(available).then((gauge) => {
      const glow = gauge.querySelector('.mi-defensive-premium__dial-glow')!
      expect(glow).not.toBeNull()
      expect(glow.getAttribute('aria-hidden')).toBe('true')
      const circle = glow.querySelector('[data-dial-glow]')!
      expect(circle.getAttribute('mask')).toBe('url(#mi-fg-dial-sweep)')
      // 遮罩里的扇形窗口存在，且它的 path 真有面积（不是空串）。
      const window = glow.querySelector('#mi-fg-dial-sweep path')!
      expect(window).not.toBeNull()
      expect((window.getAttribute('d') ?? '').length).toBeGreaterThan(20)
      // ③ 背光在刻度环之前（DOM 顺序 = 视觉在下面）。
      const ring = gauge.querySelector('.mi-defensive-premium__dial-ticks')!
      expect(glow.compareDocumentPosition(ring) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      // ④ 没有底块：这一层只有 svg，没有 background 色块的那层 div。
      const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'), 'utf8')
      const glowRule = css.slice(css.indexOf('.mi-defensive-premium__dial-glow {')).split('}')[0]!
      expect(glowRule).not.toContain('background:')
    })
  })

  it('gives the needle a glow per band, and every band reads the five portal tokens', async () => {
    // 用户 2026-12-08：指针辉光跟着档位走（现在极恐，就该是红的）。
    // 判据全部落在样式与驱动源上：五档各有一条规则、都读门户 token、辉光强度不是五份一样的值；
    // 把 token 换成写死 hex，或者只留一档，这里就红。
    const css = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'), 'utf8')
    const bands = ['extreme-fear', 'fear', 'neutral', 'greed', 'extreme-greed'] as const
    const glows: string[] = []
    for (const band of bands) {
      const marker = `[data-gauge-bucket-text='${band}'] {`
      const start = css.indexOf(marker)
      expect(start, `${band}: 没有档位规则`).toBeGreaterThan(-1)
      const block = css.slice(start, css.indexOf('}', start))
      const glow = block.match(/--mi-defensive-premium-dial-needle-glow: ([^;]+);/)?.[1]
      expect(glow, `${band}: 没有辉光变量`).toBeTruthy()
      // 颜色只许读门户 token，不许出现写死的 hex。
      expect(glow, `${band}: 辉光必须读 token`).toContain(`var(--mi-dashboard-sentiment-${band})`)
      expect(glow, `${band}: 不许写死 hex`).not.toMatch(/#[0-9a-f]{3,8}/i)
      glows.push(glow!)
    }
    // 五档不是同一份值（否则「跟档位走」就是空话）；极恐与极贪最亮，中性最小。
    expect(new Set(glows).size).toBeGreaterThan(1)
    expect(glows[0]).toContain('8px')
    expect(glows[2]).toContain('2px')
    expect(glows[4]).toContain('8px')

    // 驱动源只有一处：`data-gauge-bucket-text` 在仪表根上，切档后属性跟着变。
    const fear = await render(available)
    expect(fear.querySelector('[data-dial-art]')?.getAttribute('data-gauge-bucket-text')).toBe('extreme-fear')
    const greed = await render({ state: 'available', score: 88, bucket: 'extreme-greed', observedAt: '2026-08-04T00:00:00.000Z' })
    expect(greed.querySelector('[data-dial-art]')?.getAttribute('data-gauge-bucket-text')).toBe('extreme-greed')
  })

  it('never prints an English band word: the text comes from i18n, not from the artwork', async () => {
    // 素材里原本有 `FEAR`／`GOD` 刻字（生成时的错字），入库前已压掉。这条钉的是**渲染出来的文本**：
    // 成品里不许出现任何英文档位词，档位与分数一律走文案表。
    // 不扫源码——源码注释里说明「那两个字是生成错字」是应该留的，扫源码会把说明判成违规。
    for (const state of [available, { state: 'unavailable' as const }]) {
      const gauge = await render(state)
      const text = gauge.textContent ?? ''
      for (const word of ['FEAR', 'GREED', 'GOD']) expect(text).not.toContain(word)
    }
  })

  it('is the card’s middle column: no width of its own, rows come from the shared template', () => {
    const styles = readFileSync(resolve(process.cwd(), 'products/market-intelligence/desktop/pages/intelligence/cryptoDashboard.css'), 'utf8')
    // 列宽由卡的三列网格给（一个变量），这一列不自己定宽；行模板三列共用。
    // 三行一列（用户 2026-11-24：图 168 / 图下名字行 22 / 列尾留白）。仪表列也用这一套，图底与另两列齐平。
    expect(styles).toContain('grid-template-rows: var(--mi-defensive-premium-chart-height) auto minmax(0, 1fr)')
    // 默认 240（用户 2026-11-22 把仪表放到中间后加的宽）；940–995 那档才退回 184。
    // 两处分开断言：只写一个 `toContain(184px)` 会被窄档那条规则满足，主档写错也不红。
    expect(styles).toContain('--mi-defensive-premium-gauge-width: 184px')
    // 184 成了所有宽度的默认，960 那一档的覆盖规则随之删掉。
    expect(styles).not.toContain('@container (min-width: 940px) and (max-width: 995px)')
  })
})

/** 扫光层那一条规则体（只看它，不看同文件里别处的 blur）。 */
function sweepRuleOf(css: string): string {
  return css.slice(css.indexOf('.mi-defensive-premium__dial-sweep-window {')).split('}')[0]!
}
