// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import { drawDxyChart, showDxyChartMessage } from './dragonWorkbenchDxyChart'

function svgOf(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  document.body.append(svg)
  return svg
}

describe('DXY 走势图', () => {
  it('viewBox 按实际像素尺寸设置，日期标签不再是拉伸后的坐标', () => {
    const svg = svgOf()
    drawDxyChart(svg, [
      { at: '2026-12-16T00:00:00Z', value: 104 },
      { at: '2026-12-20T00:00:00Z', value: 105 },
      { at: '2026-12-23T00:00:00Z', value: 106 }
    ])
    expect(svg.getAttribute('viewBox')).toBe('0 0 640 108')
    expect(svg.getAttribute('preserveAspectRatio')).toBe('none')
    const labels = [...svg.querySelectorAll('text')].filter((node) => node.getAttribute('class') === null)
    expect(labels.map((node) => node.textContent)).toEqual(['12-16', '12-20', '12-23'])
    expect(svg.querySelector('.dxy-cross')).not.toBeNull()
    expect(svg.querySelector('.dxy-tip')).not.toBeNull()
  })

  it('没有历史点时清掉旧折线并显示原因', () => {
    const svg = svgOf()
    drawDxyChart(svg, [{ at: '2026-12-16T00:00:00Z', value: 104 }])
    showDxyChartMessage(svg, '走势历史暂无数据点')
    expect(svg.querySelector('polyline')).toBeNull()
    expect(svg.textContent).toContain('走势历史暂无数据点')
  })
})
