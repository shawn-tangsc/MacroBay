// @vitest-environment happy-dom
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { LongShortRatioResult } from '@capabilities/derivatives/ui'
import { PositioningRatioChart, derivativesText } from '@capabilities/derivatives/ui'

/**
 * 越界尖点必须在**渲染树里**看得见（2026-12-07 界面设计：model 算出 outliers、用例也断言了，
 * 但图里没渲染——ETH 大户账户比那个真数据尖点被顶边切掉，看起来像渲染坏了）。
 */
const hour = 3_600_000
const anchor = Date.parse('2026-12-07T10:00:00.000Z')
const at = (hoursAgo: number): string => new Date(anchor - hoursAgo * hour).toISOString()

const text = derivativesText['zh-CN'].positioning
/** 英文那套：越界说明必须是**当前语言**的键值，写死中文会在这里红。 */
const textEn = derivativesText['en-US'].positioning

const spiked: Extract<LongShortRatioResult, { state: 'available' }> = {
  state: 'available', asOf: at(0), asset: 'eth', barMs: hour, windowMs: 7 * 24 * hour,
  points: {
    topPositions: Array.from({ length: 40 }, (_, index) => ({ observedAt: at(39 - index), ratio: 1.7 })),
    // 大户账户比：正常 2.2–5.0，最后一个点冲到 6.69（真机那组数）。
    topAccounts: [
      ...Array.from({ length: 39 }, (_, index) => ({ observedAt: at(39 - index), ratio: 2.2 + (index / 39) * 2.8 })),
      { observedAt: at(0), ratio: 6.69 }
    ],
    allAccounts: Array.from({ length: 40 }, (_, index) => ({ observedAt: at(39 - index), ratio: 1.6 }))
  }
}

function measured(width: number, height: number): void {
  const isPlot = (node: Element): boolean => node.classList.contains('mi-positioning-ratio__plot')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? width : 0 }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true, get(this: HTMLElement) { return isPlot(this) ? height : 0 }
  })
}

const roots: ReturnType<typeof createRoot>[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.innerHTML = ''
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight')
})

async function render(result: typeof spiked, copy: typeof text | typeof textEn = text): Promise<HTMLElement> {
  measured(900, 160)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  roots.push(root)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(PositioningRatioChart, {
        result, text: copy as typeof text, asset: 'eth', onAssetChange: () => undefined
      })
    }))
  })
  return container
}

describe('窗口说明只在非紧凑形态出现（用户 2026-12-25）', () => {
  it('非 compact（看板/旧抽屉）仍显示「近 7 天 · 1 小时一点」', async () => {
    const container = await render(spiked, textEn)
    const windowLine = container.querySelector('.mi-positioning-ratio__window')
    expect(windowLine?.textContent).toBe(textEn.ratioWindow)
  })
})

describe('越界尖点的贴边标记', () => {
  it('6.69 的女巫点出现一个贴边标记，带 title 说明超出显示范围', async () => {
    const container = await render(spiked, textEn)
    const markers = [...container.querySelectorAll('[data-ratio-outlier]')]
    expect(markers).toHaveLength(1)
    expect(markers[0]!.getAttribute('data-ratio-outlier')).toBe('topAccounts')
    const circle = markers[0]!.querySelector('circle')!
    // 贴边：y 落在画布上沿（padding.top）。
    expect(Number(circle.getAttribute('cy'))).toBeLessThanOrEqual(20)
    // 用**当前语言**的键值断言：写死中文在英文渲染下必须红。
    const expected = textEn.ratioOutlierRange
      .replace('{series}', textEn.ratioSeries.topAccounts)
      .replace('{ratio}', '6.69')
    expect(markers[0]!.querySelector('title')?.textContent).toBe(expected)
  })

  it('没有越界点时不该凭空长标记', async () => {
    const calm = {
      ...spiked,
      points: {
        ...spiked.points,
        topAccounts: Array.from({ length: 40 }, (_, index) => ({ observedAt: at(39 - index), ratio: 2.4 }))
      }
    }
    const container = await render(calm)
    expect(container.querySelectorAll('[data-ratio-outlier]')).toHaveLength(0)
  })
})
