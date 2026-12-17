// @vitest-environment happy-dom
/**
 * 页头按钮状态判据（按 home.css 实际选择器 + DOM 核对）：
 * - 几何对所有状态生效：启用/禁用切换不跳尺寸与圆角；
 * - 外观只对可用态生效：真实 disabled 交回禁用外观并弱化底/描边；
 * - 禁用不改字透明度（不压字），只有示例模式两颗静态按钮保留 opacity:1。
 * 浅色/深色外层主题下都跑一遍。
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

interface CssRule {
  selector: string
  body: string
}

/** 取出 home.css 中 `.mbh-actions` 范围内的规则（先去掉注释，避免注释里的分号干扰）。 */
function actionRules(): CssRule[] {
  const rules: CssRule[] = []
  const withoutComments = CSS.replace(/\/\*[\s\S]*?\*\//gu, '')
  const pattern = /([^{}]+)\{([^{}]*)\}/gu
  for (const match of withoutComments.matchAll(pattern)) {
    const selector = (match[1] ?? '').trim()
    const body = match[2] ?? ''
    if (!selector.includes('.mbh-actions')) continue
    rules.push({ selector, body })
  }
  return rules
}

const declared = (body: string, property: string): string | null => {
  const line = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'u').exec(body)
  return line?.[1]?.trim() ?? null
}

const RULES = actionRules()

const geometryRule = RULES.find((rule) =>
  rule.selector === '.mbh-root .mbh-actions .ant-btn' && declared(rule.body, 'padding') !== null)
const appearanceRule = RULES.find((rule) =>
  rule.selector.includes('.mbh-root .mbh-actions .ant-btn:not(:disabled)'))
const demoRule = RULES.find((rule) => rule.selector.includes('[data-demo-static]') && declared(rule.body, 'opacity') !== null)
const disabledRule = RULES.find((rule) => rule.selector.includes('.ant-btn:disabled') && declared(rule.body, 'color') !== null)
const lowOpacityRules = RULES.filter((rule) => {
  const opacity = declared(rule.body, 'opacity')
  return opacity !== null && Number(opacity) < 1
})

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

describe('页头按钮状态', () => {
  it('几何规则不带状态限定，禁用与启用共享同一套内边距/圆角/字号', () => {
    expect(geometryRule).toBeDefined()
    expect(geometryRule?.selector).toBe('.mbh-root .mbh-actions .ant-btn')
    expect(declared(geometryRule?.body ?? '', 'padding')).toBe('6px 11px')
    expect(declared(geometryRule?.body ?? '', 'border-radius')).toBe('9px')
    expect(declared(geometryRule?.body ?? '', 'font-size')).toBe('var(--mbh-fs-11)')
    expect(declared(geometryRule?.body ?? '', 'border-width')).toBe('1px')
    expect(declared(geometryRule?.body ?? '', 'border-style')).toBe('solid')
    // 外观属性不留在几何规则里，避免禁用时被整条带掉。
    expect(declared(geometryRule?.body ?? '', 'background')).toBeNull()
    expect(declared(geometryRule?.body ?? '', 'border-color')).toBeNull()
    expect(declared(geometryRule?.body ?? '', 'color')).toBeNull()
  })

  it('外观规则只挂可用态；禁用规则弱化底与描边、不压字，示例静态按钮 opacity:1', () => {
    expect(appearanceRule?.selector).toContain(':not(:disabled)')
    expect(declared(appearanceRule?.body ?? '', 'background')).not.toBeNull()
    expect(declared(appearanceRule?.body ?? '', 'border-color')).not.toBeNull()
    expect(declared(appearanceRule?.body ?? '', 'color')).toBe('var(--text)')

    expect(disabledRule).toBeDefined()
    expect(declared(disabledRule?.body ?? '', 'border-color')).toBe('rgba(61, 255, 240, 0.15)')
    expect(declared(disabledRule?.body ?? '', 'background')).toBe('rgba(61, 255, 240, 0.04)')
    expect(declared(disabledRule?.body ?? '', 'color')).toBe('var(--muted)')
    // 禁用不乘透明度：没有任何 opacity<1 的规则会命中禁用按钮。
    expect(declared(disabledRule?.body ?? '', 'opacity')).toBeNull()
    expect(lowOpacityRules).toHaveLength(0)

    expect(demoRule?.selector).toContain('data-demo-static')
    expect(declared(demoRule?.body ?? '', 'opacity')).toBe('1')
  })

  it('示例模式两颗静态按钮命中几何/外观/opacity:1，不设原生 disabled', async () => {
    await act(async () => {
      root?.render(createElement(HomePage, { language: 'zh-CN', screen: SNAPSHOT, example: true }))
    })
    const buttons = [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions .ant-btn') ?? [])]
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button.disabled).toBe(false)
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.hasAttribute('data-demo-static')).toBe(true)
      expect(button.matches(geometryRule?.selector ?? '')).toBe(true)
      expect(button.matches(appearanceRule?.selector ?? '')).toBe(true)
      expect(button.matches(demoRule?.selector ?? '')).toBe(true)
      expect(button.matches(disabledRule?.selector ?? '')).toBe(false)
    }
  })

  it.each([
    ['light', antdTheme.defaultAlgorithm],
    ['dark', antdTheme.darkAlgorithm]
  ])('真实模式按钮在 %s 主题下：启用与禁用几何一致，禁用才走弱化外观且不命中 opacity:1', async (_label, algorithm) => {
    const LiveActions = () => createElement('div', null,
      createElement(Button, { size: 'small', type: 'text' }, '生成帖子'),
      createElement(Button, { size: 'small', type: 'text', disabled: true }, platformText['zh-CN'].home.actions.generate)
    )
    await act(async () => {
      root?.render(createElement(ConfigProvider, { theme: { algorithm } },
        createElement(HomePage, {
          language: 'zh-CN',
          screen: SNAPSHOT,
          headerActions: createElement(LiveActions)
        })
      ))
    })
    const buttons = [...(container?.querySelectorAll<HTMLButtonElement>('.mbh-actions .ant-btn') ?? [])]
    expect(buttons).toHaveLength(2)
    const [enabled, disabled] = buttons as [HTMLButtonElement, HTMLButtonElement]

    expect(enabled.disabled).toBe(false)
    expect(disabled.disabled).toBe(true)
    expect(disabled.hasAttribute('data-demo-static')).toBe(false)
    expect(disabled.getAttribute('aria-disabled')).toBeNull()

    // 几何对所有状态生效。
    for (const button of [enabled, disabled]) {
      expect(button.matches(geometryRule?.selector ?? '')).toBe(true)
    }
    // 外观只对可用态生效。
    expect(enabled.matches(appearanceRule?.selector ?? '')).toBe(true)
    expect(disabled.matches(appearanceRule?.selector ?? '')).toBe(false)
    expect(disabled.matches(disabledRule?.selector ?? '')).toBe(true)
    expect(enabled.matches(disabledRule?.selector ?? '')).toBe(false)
    // 真实 disabled 不命中示例静态按钮那条 opacity:1，也不命中任何 opacity<1。
    expect(disabled.matches(demoRule?.selector ?? '')).toBe(false)
    for (const rule of lowOpacityRules) {
      expect(disabled.matches(rule.selector)).toBe(false)
    }
  })
})
