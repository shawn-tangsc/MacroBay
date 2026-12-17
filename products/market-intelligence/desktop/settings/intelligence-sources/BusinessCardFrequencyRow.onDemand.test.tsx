// @vitest-environment happy-dom
import { act } from 'react'
import { renderWithSourcesUi } from './sourcesUiTestSupport'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { BusinessCardFrequencyRow } from '@capabilities/data-sources/ui'

/**
 * 设置页第二行的第三种形态：**按需读的源没有频率可设**（用户 2026-12-07）。
 *
 * 三条判定：
 * - 按需读的格仍然占第二行（设置页的机械判据要求「每个已启用的格都有第二行」），
 *   但**不画档位下拉**、也不出现「频率」这个标签——它没有采集节奏；
 * - 正文只留值「按需读取」，「为什么没有节奏」那句进 ⓘ（正文说明句门禁要求）；
 * - 普通可调档的行不受影响，仍然画频率标签与下拉。
 */
const text: Readonly<Record<string, string>> = {
  'settings.intelligenceSources.collectionPolicy.frequency': '频率',
  'settings.intelligenceSources.collectionPolicy.onDemandValue': '按需读取',
  'settings.intelligenceSources.collectionPolicy.onDemandNote': '画图时才读取，不需要设置采集节奏。',
  'settings.intelligenceSources.collectionPolicy.notConfigurableAria': '这一行不能修改的说明',
  'settings.intelligenceSources.collectionPolicy.presets.manual': '手动',
  'settings.intelligenceSources.collectionPolicy.presets.balanced': '均衡',
  'settings.intelligenceSources.collectionPolicy.presets.frequent': '高频'
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const resolveText = (key: string): string => text[key] ?? key

function render(props: Parameters<typeof BusinessCardFrequencyRow>[0]): void {
  act(() => renderWithSourcesUi(root!, <BusinessCardFrequencyRow {...props} />))
}

describe('设置页的第二行', () => {
  it('按需读的源：占一行、只写值，说明进 ⓘ，不画频率标签也不画下拉', () => {
    render({ onDemand: true, resolveText, timeZone: 'Asia/Shanghai' })
    const row = host.querySelector('[data-preset-row]')!
    expect(row).not.toBeNull()
    // 正文只留值「按需读取」；「为什么没有节奏」那句是说明，进 ⓘ，不再压在正文里。
    expect(row.textContent).toContain('按需读取')
    expect(row.textContent).not.toContain('画图时才读取')
    expect(row.textContent).not.toContain('频率')
    // 说明还在，只是搬进了那一颗 ⓘ（读者点开才看到）。
    expect(row.querySelector('button')).not.toBeNull()
    expect(host.querySelector('.ant-select')).toBeNull()
    expect(row.getAttribute('data-preset-on-demand')).toBe('true')
  })

  it('可调档的行照旧：频率标签与下拉都在', () => {
    render({ preset: 'balanced', onPresetChange: () => undefined, resolveText, timeZone: 'Asia/Shanghai' })
    expect(host.textContent).toContain('频率')
    expect(host.querySelector('.ant-select')).not.toBeNull()
    expect(host.querySelector('[data-preset-on-demand]')).toBeNull()
  })
})
