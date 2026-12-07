// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AnalysisRunTargetButton, type AnalysisRunTargetText } from './AnalysisRunTargetButton'

/**
 * 「立即分析」的链路下拉（用户 2026-12-07 09:5x）。
 *
 * 五条反向判据里的三条在这一层：选寅虎必须把 `fear-greed` 交给运行（不是盘口）、
 * 下拉里不许出现辰龙/申猴、菜单是自己带可访问名的那一个（不是自绘浮层）。
 */
const text: AnalysisRunTargetText = {
  aria: '选择这次分析跑哪一档',
  options: {
    'market-state': '子鼠 · 市场状态',
    'fear-greed': '寅虎 · 恐惧贪婪',
    capital: '未羊 · 资金面',
    'open-interest': '戌狗 · 永续持仓',
    scheduledOpen: '酉鸡 · 定时盘口'
  }
}

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount(overrides: Partial<{ inFlight: boolean; onRun: (target: string) => void }> = {}): Promise<{
  host: HTMLDivElement
  action: HTMLButtonElement
  chevron: HTMLButtonElement
  onRun: ReturnType<typeof vi.fn>
}> {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  const onRun = vi.fn(overrides.onRun)
  await act(async () => {
    root!.render(createElement(AnalysisRunTargetButton, {
      inFlight: overrides.inFlight ?? false,
      label: '立即分析',
      onRun,
      text
    }))
  })
  const action = host.querySelector('button')
  const chevron = host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
  expect(action).not.toBeNull()
  expect(chevron).not.toBeNull()
  return { host, action: action!, chevron: chevron!, onRun }
}

function items(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]')]
}

async function open(trigger: HTMLButtonElement): Promise<void> {
  await act(async () => { trigger.click() })
}

describe('立即分析的链路下拉', () => {
  it('keeps the one-click action: 立即分析 runs the default chain without opening anything', async () => {
    const { action, onRun } = await mount()
    expect(items()).toHaveLength(0)
    await act(async () => { action.click() })
    expect(onRun).toHaveBeenCalledWith('scheduledOpen')
    expect(items()).toHaveLength(0)
  })

  it('opens from the independent chevron, which announces itself as a menu trigger', async () => {
    const { chevron } = await mount()
    expect(chevron.getAttribute('aria-haspopup')).toBe('menu')
    expect(chevron.getAttribute('aria-expanded')).toBe('false')
    await open(chevron)
    expect(items()).toHaveLength(5)
    expect(chevron.getAttribute('aria-expanded')).toBe('true')
    // 那颗箭头是**独立**的一颗：它不能就是执行按钮本身。
    expect(chevron.getAttribute('aria-label')).toBe('选择这次分析跑哪一档')
  })

  it('offers exactly five chains, each as the badge emoji plus its name', async () => {
    const { chevron } = await mount()
    await open(chevron)
    expect(items().map(item => item.textContent)).toEqual([
      '🐭 子鼠 · 市场状态',
      '🐯 寅虎 · 恐惧贪婪',
      '🐐 未羊 · 资金面',
      '🐶 戌狗 · 永续持仓',
      '🐔 酉鸡 · 定时盘口'
    ])
    // 辰龙要绑一场具体发布、申猴按新闻条目触发：都不能空跑，不许出现在下拉里。
    expect(document.body.textContent).not.toContain('辰龙')
    expect(document.body.textContent).not.toContain('申猴')
  })

  it('names the menu itself for screen readers instead of printing the key', async () => {
    const { chevron } = await mount()
    await open(chevron)
    expect(document.querySelector('[data-context-menu] [role="menu"]')?.getAttribute('aria-label')).toBe('选择这次分析跑哪一档')
    expect(document.body.textContent).not.toContain('runTarget')
  })

  it('runs the chain the reader picked, and closes behind it', async () => {
    const { chevron, onRun } = await mount()
    await open(chevron)
    const tiger = items().find(item => item.textContent?.includes('寅虎'))
    expect(tiger).toBeDefined()
    await act(async () => { tiger!.click() })
    expect(onRun).toHaveBeenCalledWith('fear-greed')
    expect(items()).toHaveLength(0)
  })

  it('keeps 酉鸡 as the default chain, carrying no module', async () => {
    const { chevron, onRun } = await mount()
    await open(chevron)
    const rooster = items().find(item => item.textContent?.includes('酉鸡'))
    await act(async () => { rooster!.click() })
    expect(onRun).toHaveBeenCalledWith('scheduledOpen')
  })

  it('closes on Escape and gives the focus back to the chevron', async () => {
    const { chevron } = await mount()
    await open(chevron)
    expect(items()).toHaveLength(5)
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(items()).toHaveLength(0)
    expect(document.activeElement).toBe(chevron)
  })

  it('does not open while a run is in flight', async () => {
    const { action, chevron } = await mount({ inFlight: true })
    expect(action.disabled).toBe(true)
    expect(chevron.disabled).toBe(true)
    await open(chevron)
    expect(items()).toHaveLength(0)
  })
})
