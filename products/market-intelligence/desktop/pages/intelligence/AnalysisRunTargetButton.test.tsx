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
    'market-state': '子鼠 · 行情观察台',
    'market-state-weekly': '子鼠 · 行情观察台（每周）',
    'fear-greed': '寅虎 · 情绪交易所',
    capital: '未羊 · 资金账房',
    'open-interest': '戌狗 · 合约赌坊',
    scheduledOpen: '酉鸡 · 开盘钟楼'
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
  expect(action).not.toBeNull()
  return { host, action: action!, onRun }
}

function items(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]')]
}

async function open(trigger: HTMLButtonElement): Promise<void> {
  await act(async () => { trigger.click() })
}

describe('立即分析的链路下拉', () => {
  /**
   * 用户 2026-12-07 11:2x：「无论如何都要用户选的，不是默认鸡」。
   * 点一下只开门，不跑任何一档；不选就关掉，什么都不发生。
   */
  it('opens the menu on click and starts nothing until the reader picks', async () => {
    const { action, onRun } = await mount()
    expect(action.getAttribute('aria-haspopup')).toBe('menu')
    expect(action.getAttribute('aria-expanded')).toBe('false')
    await act(async () => { action.click() })
    expect(action.getAttribute('aria-expanded')).toBe('true')
    expect(items()).toHaveLength(6)
    expect(onRun).not.toHaveBeenCalled()
  })

  it('offers every chain, each as the badge emoji plus its name', async () => {
    const { action } = await mount()
    await open(action)
    // 子鼠两项共用子鼠那一枚徽记（同一个作者），名字里的括号分清是哪一份。
    expect(items().map(item => item.textContent)).toEqual([
      '🐭 子鼠 · 行情观察台',
      '🐭 子鼠 · 行情观察台（每周）',
      '🐯 寅虎 · 情绪交易所',
      '🐐 未羊 · 资金账房',
      '🐶 戌狗 · 合约赌坊',
      '🐔 酉鸡 · 开盘钟楼'
    ])
    // 辰龙要绑一场具体发布、申猴按新闻条目触发：都不能空跑，不许出现在下拉里。
    expect(document.body.textContent).not.toContain('辰龙')
    expect(document.body.textContent).not.toContain('申猴')
  })

  /** 没有默认项：不许写「默认」、不许高亮预选（反向）。 */
  it('marks no item as the default and pre-selects nothing', async () => {
    const { action } = await mount()
    await open(action)
    expect(document.body.textContent).not.toContain('默认')
    expect(document.body.textContent).not.toContain('(default)')
    for (const item of items()) {
      expect(item.getAttribute('aria-selected')).not.toBe('true')
      expect(item.className).not.toContain('ant-menu-item-selected')
    }
  })

  it('names the menu itself for screen readers instead of printing the key', async () => {
    const { action } = await mount()
    await open(action)
    expect(document.querySelector('[data-context-menu] [role="menu"]')?.getAttribute('aria-label')).toBe('选择这次分析跑哪一档')
    expect(document.body.textContent).not.toContain('runTarget')
  })

  it('runs the chain the reader picked, and closes behind it', async () => {
    const { action, onRun } = await mount()
    await open(action)
    const tiger = items().find(item => item.textContent?.includes('寅虎'))
    expect(tiger).toBeDefined()
    await act(async () => { tiger!.click() })
    expect(onRun).toHaveBeenCalledWith('fear-greed')
    expect(items()).toHaveLength(0)
    expect(onRun).toHaveBeenCalledTimes(1)
  })

  it('runs nothing when the reader closes the menu without choosing', async () => {
    const { action, onRun } = await mount()
    await open(action)
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(items()).toHaveLength(0)
    expect(onRun).not.toHaveBeenCalled()
  })

  it('closes on Escape and gives the focus back to the button', async () => {
    const { action } = await mount()
    await open(action)
    expect(items()).toHaveLength(6)
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(items()).toHaveLength(0)
    expect(document.activeElement).toBe(action)
  })

  it('does not open while a run is in flight', async () => {
    const { action } = await mount({ inFlight: true })
    expect(action.disabled).toBe(true)
    await open(action)
    expect(items()).toHaveLength(0)
  })
})
