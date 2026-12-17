// @vitest-environment happy-dom
/**
 * 页头按钮的禁用态判据：只有示例模式两颗静态按钮保留 opacity:1；
 * 真实模式的 disabled 按钮（如「生成帖子」未接线）必须交回 antd 禁用色 + 0.45 弱化。
 * 浅色/深色外层主题下都按 DOM 与 home.css 的实际选择器核对。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Button, ConfigProvider, theme as antdTheme } from 'antd'

import { platformText } from '../../i18n/platformText'
import { HomePage } from './HomePage'
import type { ResolvedHomeScreen } from './homeScreenText'

const CSS = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')

const SNAPSHOT: ResolvedHomeScreen = {
  title: '总览',
  terminalTitle: 'shell',
  terminalIntro: [],
  duty: { label: '值守', facts: [] },
  usage: { title: '用量', meta: '今日' },
  roles: [],
  tasks: [],
  flows: []
}

/** 取出 home.css 中 `.mbh-actions` 范围内声明了 opacity 的规则选择器。 */
function opacitySelectors(): { opacity: string; selector: string }[] {
  const rules: { opacity: string; selector: string }[] = []
  const withoutComments = CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
  const pattern = /([^{}]+)\{([^{}]*)\}/gu
  for (const match of withoutComments.matchAll(pattern)) {
    const selector = (match[1] ?? '').trim()
    const body = match[2] ?? ''
    if (!selector.includes('.mbh-actions')) continue
    const opacity = /(?:^|;)\s*opacity\s*:\s*([^;]+)/u.exec(body)?.[1]?.trim()
    if (opacity === undefined) continue
    rules.push({ opacity, selector })
  }
  return rules
}

const OPACITY_ONE_SELECTOR = opacitySelectors()
  .filter((rule) => rule.opacity === '1')
  .map((rule) => rule.selector)
  .join(', ')

let container: HTMLDivElement | undefined
let root: Root | undefined
beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => {
      current.unmount()
    })
  }
  container = undefined
  document.body.replaceChildren()
})

describe('页头按钮禁用态', () => {
  it('示例模式两颗静态按钮命中 opacity:1 规则且不设原生 disabled', async () => {
    expect(OPACITY_ONE_SELECTOR).toContain('data-demo-static')
    await act(async () => {
      root?.render(createElement(HomePage, { language: 'zh-CN', screen: SNAPSHOT, example: true }))
    })
    const buttons = [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions .ant-btn') ?? [])]
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button.disabled).toBe(false)
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.hasAttribute('data-demo-static')).toBe(true)
      expect(button.matches(OPACITY_ONE_SELECTOR)).toBe(true)
    }
  })

  it.each([
    ['light', antdTheme.defaultAlgorithm],
    ['dark', antdTheme.darkAlgorithm]
  ])('真实模式 disabled 按钮在 %s 主题下不命中 opacity:1 规则', async (_label, algorithm) => {
    const LiveActions = () => createElement(Button, { size: 'small', type: 'text', disabled: true },
      platformText['zh-CN'].home.actions.generate)
    await act(async () => {
      root?.render(createElement(ConfigProvider, { theme: { algorithm } },
        createElement(HomePage, {
          language: 'zh-CN',
          screen: SNAPSHOT,
          headerActions: createElement(LiveActions)
        })
      ))
    })
    const button = container?.querySelector<HTMLButtonElement>('.mbh-actions .ant-btn')
    expect(button).not.toBeNull()
    expect(button?.disabled).toBe(true)
    expect(button?.hasAttribute('data-demo-static')).toBe(false)
    expect(button?.getAttribute('aria-disabled')).toBeNull()
    expect(button?.matches(OPACITY_ONE_SELECTOR)).toBe(false)
    // 真实 disabled 的弱化规则必须存在，且不依赖外层主题。
    const dimmed = opacitySelectors().filter((rule) => rule.selector.includes(':disabled') && rule.selector.includes('.mbh-actions'))
    expect(dimmed.map((rule) => rule.opacity)).toContain('0.45')
  })
})
