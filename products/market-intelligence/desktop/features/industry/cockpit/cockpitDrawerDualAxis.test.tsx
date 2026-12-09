// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { CockpitDualAxisChart, DUAL_AXIS_FALLBACK_WIDTH } from './CockpitDualAxisChart'
import { CockpitDrawerSections } from './CockpitDrawerSections'
import { productText } from '../../../shared/i18n/productText'

const DRAWER = productText['zh-CN'].pages.intelligence.portal.dashboard.cockpitDrawer

/**
 * 双轴图的宽度跟着容器走（界面设计 2026-12-09 拒签第 4 条）。
 *
 * 原来写死 768：800 宽的抽屉对得上，窄一档就整幅越出。这条用例给一个窄宽（640），断两件事：
 * 坐标系宽度等于量到的宽度、**没有 viewBox 越界**（绘图区右缘 + 右侧标注区都不出画布）。
 */
const TEXT = { notConnected: '未接', oiLabel: '持仓名义额', fundingLabel: '资金费率' }

const series = (count: number, from: number) => Array.from({ length: count }, (_, index) => ({
  observedAt: new Date(Date.UTC(2026, 11, 9, 0, 0) + index * 3_600_000).toISOString(),
  notionalUsd: from + index * 1e7
}))

const fundingSeries = (count: number) => Array.from({ length: count }, (_, index) => ({
  observedAt: new Date(Date.UTC(2026, 11, 9, 0, 0) + index * 3_600_000).toISOString(),
  ratePercent: index % 2 === 0 ? 0.0062 : -0.0031
}))

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
})

function measured(width: number): void {
  const isBox = (node: Element): boolean => node.classList.contains('mi-cockpit-drawer__chart-box')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return isBox(this) ? width : 0 }
  })
}

async function mount(width: number): Promise<HTMLElement> {
  measured(width)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(createElement(CockpitDualAxisChart, {
      oi: series(24, 8.9e9), funding: fundingSeries(8), window: '24h', text: TEXT, height: 160
    }))
  })
  return host
}

describe('双轴图按容器实测宽度画', () => {
  it('窄档（640）：坐标系宽度 = 量到的宽度，不是写死的 768', async () => {
    const host = await mount(640)
    const svg = host.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBe('0 0 640 160')
    // 兜底值只用于量不到的时候。
    expect(DUAL_AXIS_FALLBACK_WIDTH).toBe(768)
  })

  it('窄档：图里每一处 x 都不越出画布（含右侧现值标注）', async () => {
    const host = await mount(640)
    const svg = host.querySelector('svg')!
    const viewWidth = Number(svg.getAttribute('viewBox')!.split(' ')[2])
    expect(viewWidth).toBe(640)

    // 线：每个点的 x 都在 [0, width] 内。
    for (const path of svg.querySelectorAll('path')) {
      const d = path.getAttribute('d') ?? ''
      for (const match of d.matchAll(/[ML](-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)) {
        const x = Number(match[1])
        expect(x, `x=${x} 越出 0..${viewWidth}`).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(viewWidth)
      }
    }
    // 零线：终点不越过绘图区右缘。
    const zero = svg.querySelector('.mi-cockpit-drawer__zero')!
    expect(Number(zero.getAttribute('x2'))).toBeLessThanOrEqual(viewWidth)
  })

  it('两条线真的可见：路径带着被样式接住的类，末端现值贴轴内侧右端不越界', async () => {
    const host = await mount(640)
    const svg = host.querySelector('svg')!
    expect(svg.querySelector('.mi-cockpit-drawer__oi-line')).not.toBeNull()
    expect(svg.querySelector('.mi-cockpit-drawer__funding-line')).not.toBeNull()
    // 2026-12-09 真机：图区一片空，因为上面这两个类在样式里一条规则都没有（path 默认 stroke:none）。
    const css = readFileSync(resolve(__dirname, 'cockpitDrawer.css'), 'utf8')
    expect(css).toMatch(/\.mi-cockpit-drawer__oi-line\s*\{[^}]*stroke:/)
    expect(css).toMatch(/\.mi-cockpit-drawer__funding-line\s*\{[^}]*stroke:/)

    const values = [...svg.querySelectorAll('[data-cockpit-axis-value]')]
    expect(values).toHaveLength(2)
    for (const text of values) {
      expect(text.getAttribute('text-anchor')).toBe('end')
      const x = Number(text.getAttribute('x'))
      expect(x).toBeLessThanOrEqual(640)
      // 与画布右缘至少留 8px（2026-12-09 真机：压在右缘上被裁）。
      expect(640 - x, '末端值贴边了').toBeGreaterThanOrEqual(8)
      // 而且必须落在**绘图区之外**那条带子里：线的末点 x 是 640-74=566，标注要更靠右，才压不到曲线。
      expect(x, '末端值压到曲线上了').toBeGreaterThan(566)
    }
    // 两个末端值不许叠成一行：纵向至少隔 12px（费率与 OI 挨近时会被推开）。
    const ys = values.map((node) => Number(node.getAttribute('y')))
    expect(Math.abs(ys[0]! - ys[1]!), '两个末端值叠在一起了').toBeGreaterThanOrEqual(12)
    // 费率按 4 位有效数字、剥尾零：末点源值 −0.0031 本身就是百分数 → −0.0031%。
    // （以前这里还乘了一次 100，真机上刻度就成了 ±0.9% —— 用户 2026-12-09 报的那 ~100 倍差。）
    const funding = values.find((node) => node.getAttribute('data-cockpit-axis-value') === 'funding')!
    expect(funding.textContent ?? '').toBe('−0.0031%')
  })

  /**
   * 真机 2026-12-09：橙线只在最右边一小段——持仓序列比费率序列短，两条各自铺开后再按并集做时间轴，
   * 短的那条只能占一段。判据：两条线必须落在同一个时间窗里（取交集），且左右两把尺子的刻度都要标出来。
   */
  it('两条线同窗：短序列裁到交集，左右两把尺子的刻度都标出来', async () => {
    const measured = ((): void => {
      const isBox = (node: Element): boolean => node.classList.contains('mi-cockpit-drawer__chart-box')
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true, get(this: HTMLElement) { return isBox(this) ? 720 : 0 }
      })
    })()
    void measured
    // 持仓只有最近 4 小时，费率有 24 小时：交集是最近 4 小时。
    const shortOi = series(4, 8.9e9)
    const longFunding = fundingSeries(24)
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(CockpitDualAxisChart, {
        oi: shortOi, funding: longFunding, window: '24h', text: TEXT, height: 160
      }))
    })
    const svg = host.querySelector('svg')!
    expect(svg.getAttribute('data-span-from')).toBe(shortOi[0]!.observedAt)
    expect(svg.getAttribute('data-span-to')).toBe(shortOi[shortOi.length - 1]!.observedAt)
    // 两条线的 x 都必须落在这个窗内：橙色第一点不能出现在窗口左侧。
    const left = Number(svg.getAttribute('viewBox')!.split(' ')[2]) === 0 ? 0 : 8
    for (const path of svg.querySelectorAll('path')) {
      const d = path.getAttribute('d') ?? ''
      const xs = [...d.matchAll(/[ML]([\d.]+) /g)].map((match) => Number(match[1]))
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(left - 0.01)
    }
    // 两把尺子各有三个刻度：左轴美元、右轴百分比。
    // 左轴取 4 个刻度（用户 2026-12-09：原来 3 个头一个还被裁掉）。
    expect(svg.querySelectorAll('[data-axis-tick="oi"]').length).toBe(4)
    expect(svg.querySelectorAll('[data-axis-tick="funding"]').length).toBe(3)
    expect(svg.querySelector('[data-axis-tick="oi"]')?.textContent).toMatch(/^\$/)
    expect(svg.querySelector('[data-axis-tick="funding"]')?.textContent).toMatch(/%$/)
  })

  /**
   * 解释句不进正文（用户 2026-11-10 的界面通则）：正文只留小标题与图，
   * 「橙线是持仓名义额、紫线是费率……」这句收进标题右侧那颗 ⓘ。
   */
  it('段头的「怎么看」收进 ⓘ：正文里没有那句，按钮有可访问名', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(CockpitDrawerSections, {
        text: DRAWER, asset: 'btc', window: '7d', onWindowChange: () => undefined
      }) }))
    })
    const section = host.querySelector('[data-cockpit-section="series"]')!
    expect(section.textContent, '解释句还在正文里').not.toContain(DRAWER.sectionSeriesHow)
    const button = section.querySelector('button[aria-label]')
    expect(button, '那颗 ⓘ 不见了').not.toBeNull()
    expect(button!.getAttribute('aria-label')).toBe(DRAWER.sectionInfoAria)
  })

  /**
   * 三条（用户 2026-12-09）：①图例带两个色块与两条线的名字；②右轴刻度里不许出现 `$`
   * （持仓现值贴在橙线末端，不混进费率刻度列）；③左轴四个刻度、最外侧两个都落在画布内。
   */
  it('图例两条线、右轴只有百分比、左轴刻度不越界', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(CockpitDualAxisChart, {
        oi: series(24, 8.9e9), funding: fundingSeries(24), window: '24h', text: TEXT, height: 160
      }))
    })
    const legend = host.querySelector('[data-cockpit-legend="dual-axis"]')!
    expect(legend).not.toBeNull()
    expect(legend.querySelectorAll('i')).toHaveLength(2)
    expect(legend.textContent).toContain(TEXT.oiLabel)
    expect(legend.textContent).toContain(TEXT.fundingLabel)
    const svg = host.querySelector('svg')!
    // 右轴（费率）刻度：只有百分比，没有美元。
    const fundingTicks = [...svg.querySelectorAll('[data-axis-tick="funding"]')].map((n) => n.textContent ?? '')
    expect(fundingTicks.length).toBeGreaterThan(0)
    for (const tick of fundingTicks) {
      expect(tick, '右轴混进了美元值').not.toContain('$')
      expect(tick).toMatch(/%$/)
    }
    // 左轴刻度：4 个，文本都以 $ 开头。
    const oiTicks = [...svg.querySelectorAll('[data-axis-tick="oi"]')].map((n) => n.textContent ?? '')
    expect(oiTicks).toHaveLength(4)
    for (const tick of oiTicks) expect(tick).toMatch(/^\$/)
    await act(async () => { root.unmount() })
  })

  it('量不到时退回兜底宽度，仍然画得出来（静态渲染/首帧）', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    roots.push(root)
    await act(async () => {
      root.render(createElement(CockpitDualAxisChart, {
        oi: series(24, 8.9e9), funding: fundingSeries(8), window: '24h', text: TEXT
      }))
    })
    expect(host.querySelector('svg')!.getAttribute('viewBox')).toBe(`0 0 ${DUAL_AXIS_FALLBACK_WIDTH} 160`)
  })
})
