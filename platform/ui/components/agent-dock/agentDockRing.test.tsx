// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { AgentDockHost } from './AgentDockHost'
import { registerAgentDockContent, resetAgentDockContentForTests } from './agentDockRegistry'

/**
 * 这颗钮的**可见直径**与**边界**（界面设计 2026-12-06 确诊：素材边缘 rgb(45,70,76) 与深色
 * `--surface` 几乎同亮度，1px 描边只有 1.0–1.3:1，用户看到的是「都是黑的、被藏进后面」）。
 *
 * 两条判据都在**计算值**上，不是源码文本：
 * - 直径：`width/height` 仍是 56 / 44，且 `border-width: 0`——环不许用 border，`border-box`
 *   会把 56 切成 54，头像跟着缩一圈；
 * - 边界：三层 `box-shadow` 在、顺序对（发丝环 → 对偶辉光 → 落地影），少一层或换序都红。
 */

// 真样式表注入：happy-dom 会做一次级联，`getComputedStyle` 因此读得到这条规则的声明。
const styleText = readFileSync(join(__dirname, 'agentDock.css'), 'utf8')

let root: Root | undefined

beforeEach(() => {
  resetAgentDockContentForTests()
  const style = document.createElement('style')
  style.textContent = styleText
  style.setAttribute('data-agent-dock-css', '')
  document.head.append(style)
  registerAgentDockContent({
    productId: 'alpha',
    onActivate: () => undefined,
    labelKey: 'test.open',
    resolveText: (value) => value
  })
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  document.head.querySelector('[data-agent-dock-css]')?.remove()
})

const dockButton = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('[data-agent-floating-button]')

/**
 * 按**括号外**的逗号切层：颜色是 `color-mix(in srgb, …)`，里面有逗号，直接 `split(',')` 会切碎。
 */
function shadowLayers(button: HTMLButtonElement): string[] {
  const text = getComputedStyle(button).boxShadow
  const layers: string[] = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      layers.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim() !== '') layers.push(current.trim())
  return layers
}

describe('全局浮钮的可见直径与边界', () => {
  it('keeps the avatar at its full 56 / 44 diameter: no border to eat into it', async () => {
    const mount = async (): Promise<void> => {
      const host = document.createElement('div')
      document.body.append(host)
      root = createRoot(host)
      await act(async () => {
        root!.render(<AgentDockHost activeProductId="alpha" />)
      })
    }

    await mount()
    const wide = getComputedStyle(dockButton()!)
    expect(wide.width).toBe('56px')
    expect(wide.height).toBe('56px')
    // 环用 box-shadow，不用 border：border-box 下 1px 边会把 56 切成 54。
    expect(wide.borderWidth).toBe('0px')

    await act(async () => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<AgentDockHost activeProductId="alpha" compact />)
    })

    const narrow = getComputedStyle(dockButton()!)
    expect(narrow.width).toBe('44px')
    expect(narrow.height).toBe('44px')
    expect(narrow.borderWidth).toBe('0px')
  })

  it('draws three shadow layers in the agreed order: hairline ring, glow, drop shadow', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(<AgentDockHost activeProductId="alpha" />)
    })

    const layers = shadowLayers(dockButton()!)
    expect(layers).toHaveLength(3)
    // 顺序即语义：硬环管边界 → 柔辉管浮起 → 落地影管浅底贴合。换序就是换了设计。
    expect(layers[0]).toMatch(/^0 0 0 1px /)
    expect(layers[1]).toMatch(/^0 0 14px /)
    expect(layers[2]).toMatch(/^0 6px 16px /)
  })
})
