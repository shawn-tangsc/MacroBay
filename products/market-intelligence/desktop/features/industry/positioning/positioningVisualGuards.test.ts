import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { FOOTPRINT_LABEL_ROOM } from './PositioningFootprintChart'

/**
 * 两处**数值守卫**（2026-12-07 界面设计指出：这两处当时只有人眼核过，没有断言）。
 *
 * 1. `1.0` 平衡线：文字色压 `stroke-opacity` 之后与底色的合成对比度，深浅两主题都要 ≥ 3.5:1。
 *    **必须先把透明度压到底色再算**——只量颜色会放过 `.5` 那种情况（浅色 3.04:1 贴着下限）。
 * 2. 足迹图右侧标注阈值：`full` / `compact` 必须 ≥ 实测串宽 + 4px 起点偏移，
 *    否则改回 94/40 就会在 0–16px 范围内裁字且没人发现。
 *
 * 数值来源：界面设计用 9px 等宽字体实测，`最粗 44,400–44,700` = 93.86px、`最粗 44,700` = 55.9px。
 */
const repoPath = (...parts: readonly string[]): string => resolve(process.cwd(), ...parts)
const sampleModeCss = readFileSync(repoPath('products/market-intelligence/desktop/pages/intelligence/sampleMode.css'), 'utf8')
const positioningCss = readFileSync(repoPath('products/market-intelligence/desktop/features/industry/positioning/PositioningPanel.css'), 'utf8')
const platformStyles = readFileSync(repoPath('apps/desktop-shell/src/renderer/src/styles.css'), 'utf8')

const MINIMUM_BALANCE_CONTRAST = 3.5
const FULL_LABEL_TEXT_PX = 93.86
const COMPACT_LABEL_TEXT_PX = 55.9
const LABEL_ORIGIN_OFFSET_PX = 4

function channels(hex: string): readonly [number, number, number] {
  const value = hex.replace('#', '')
  return [0, 2, 4].map((index) => Number.parseInt(value.slice(index, index + 2), 16) / 255) as unknown as readonly [number, number, number]
}

function luminance(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const left = luminance(channels(a))
  const right = luminance(channels(b))
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05)
}

/** 读者眼睛看到的那个像素：颜色按 alpha 压在底色上。 */
function composite(foreground: string, surface: string, alpha: number): string {
  const fg = channels(foreground)
  const bg = channels(surface)
  const mix = fg.map((channel, index) => channel * alpha + bg[index]! * (1 - alpha))
  return `#${mix.map((channel) => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`
}

function hexIn(source: string, name: string): string | undefined {
  return new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(source)?.[1].toLowerCase()
}

/** `.mi-positioning-ratio__balance` 的 `stroke-opacity`：这就是这条线实际的透明度。 */
function balanceOpacity(): number {
  const body = /\.mi-positioning-ratio__balance\s*\{([^}]*)\}/.exec(positioningCss)?.[1]
  if (body === undefined) throw new Error('找不到 1.0 平衡线的规则')
  const value = /stroke-opacity:\s*([\d.]+)/.exec(body)?.[1]
  if (value === undefined) throw new Error('1.0 平衡线没有 stroke-opacity，量不出合成对比度')
  return Number(value)
}

const baseBlock = sampleModeCss.slice(0, sampleModeCss.indexOf(':root[data-theme='))
const lightStart = sampleModeCss.indexOf(":root[data-theme='light'] .mi-sample-surface {")
const lightBlock = sampleModeCss.slice(lightStart, sampleModeCss.indexOf('\n}', lightStart) + 2)
const platformLight = (() => {
  const start = platformStyles.indexOf(':root[data-theme="light"]')
  return platformStyles.slice(start, platformStyles.indexOf('}', start))
})()

describe('1.0 平衡线的合成对比度', () => {
  it('深色主题 ≥ 3.5:1', () => {
    const text = hexIn(baseBlock, '--mi-dashboard-text') ?? (() => { throw new Error('深色块没有 --mi-dashboard-text') })()
    const surface = hexIn(baseBlock, '--mi-dashboard-surface') ?? (() => { throw new Error('深色块没有 --mi-dashboard-surface') })()
    const alpha = balanceOpacity()
    const value = contrast(composite(text, surface, alpha), surface)
    expect(value, `深色 ${text} @ ${alpha} on ${surface} = ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(MINIMUM_BALANCE_CONTRAST)
  })

  it('浅色主题 ≥ 3.5:1（把透明度压到白底再算）', () => {
    // 浅色下 `--mi-dashboard-text` 落到平台的 `--text`，底色落到 `--surface`。
    const text = hexIn(platformLight, '--text') ?? (() => { throw new Error('平台浅色块没有 --text') })()
    const surface = hexIn(platformLight, '--surface') ?? (() => { throw new Error('平台浅色块没有 --surface') })()
    const alpha = balanceOpacity()
    const value = contrast(composite(text, surface, alpha), surface)
    expect(value, `浅色 ${text} @ ${alpha} on ${surface} = ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(MINIMUM_BALANCE_CONTRAST)
  })
})

describe('足迹图右侧标注阈值', () => {
  it('full 阈值 ≥ 实测区间串宽 + 4px（93.86 + 4 = 97.86）', () => {
    expect(FOOTPRINT_LABEL_ROOM.full).toBeGreaterThanOrEqual(FULL_LABEL_TEXT_PX + LABEL_ORIGIN_OFFSET_PX)
  })

  it('compact 阈值 ≥ 实测短串宽 + 4px（55.9 + 4 = 59.9）', () => {
    expect(FOOTPRINT_LABEL_ROOM.compact).toBeGreaterThanOrEqual(COMPACT_LABEL_TEXT_PX + LABEL_ORIGIN_OFFSET_PX)
  })
})
