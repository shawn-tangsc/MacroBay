// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AnalysisRunTargetButton, type AnalysisRunTargetText } from '@platform/ai/analysis-run/ui/AnalysisRunTargetButton'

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
  },
  ox: {
    broadcast: '丑牛 · 播报',
    preReleaseBackfill: '丑牛 · 事前补值',
    postReleaseValues: '丑牛 · 事后获取发布值或结论',
    interpretation: '丑牛 · 解读'
  },
  oxReceipt: {
    running: '正在跑一拍…',
    completed: '这一拍派出 {count} 条',
    skipped: '已有一条在跑，这次没有重复派发',
    failed: '没跑成（{code}）'
  }
}

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount(overrides: Partial<{
  inFlight: boolean
  onRun: (target: string) => void
  oxRunner: (task: string) => Promise<unknown>
}> = {}): Promise<{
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
      text,
      ...(overrides.oxRunner === undefined ? {} : { oxRunner: overrides.oxRunner as never })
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
    expect(items()).toHaveLength(10)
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
      '🐔 酉鸡 · 开盘钟楼',
      // 丑牛四个任务（用户 2026-12-15）：同一份下拉、丑牛那一枚徽记，但**不是分析档**。
      '🐂 丑牛 · 播报',
      '🐂 丑牛 · 事前补值',
      '🐂 丑牛 · 事后获取发布值或结论',
      '🐂 丑牛 · 解读'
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
    expect(items()).toHaveLength(10)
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

/**
 * 丑牛四个任务的测试按钮（用户 2026-12-15 06:1x）。
 *
 * 判据只有两条：点哪一项就跑**哪一条任务**（不是分析档、也不串档），以及回执是这一拍的真实结果
 * ——派了几条 / 失败码都要出现在页面上，而不是点了没反应。
 */
describe('丑牛四个任务的测试按钮', () => {
  it('点「播报」只跑播报那一拍，不动分析运行，回执写清派出几条', async () => {
    const oxRunner = vi.fn(async () => ({ state: 'completed' as const, task: 'broadcast' as const, dispatched: 2 }))
    const { action, onRun } = await mount({ oxRunner })
    await open(action)
    const item = items().find(candidate => candidate.textContent?.includes('丑牛 · 播报'))
    expect(item).toBeDefined()
    await act(async () => { item!.click() })
    expect(oxRunner).toHaveBeenCalledTimes(1)
    expect(oxRunner).toHaveBeenCalledWith('broadcast')
    // 它不是分析运行：那条链一次都不许被调。
    expect(onRun).not.toHaveBeenCalled()
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('[data-ox-task-receipt]')?.textContent)
      .toContain('丑牛 · 播报 · 这一拍派出 2 条')
  })

  it('四颗按钮各跑各的：解读与事前补值派的是不同任务键', async () => {
    const oxRunner = vi.fn(async (task: string) => ({ state: 'completed' as const, task, dispatched: 1 }))
    const { action } = await mount({ oxRunner })
    await open(action)
    await act(async () => {
      items().find(candidate => candidate.textContent?.includes('丑牛 · 解读'))!.click()
    })
    await act(async () => { await Promise.resolve() })
    await open(action)
    await act(async () => {
      items().find(candidate => candidate.textContent?.includes('丑牛 · 事前补值'))!.click()
    })
    await act(async () => { await Promise.resolve() })
    expect(oxRunner.mock.calls.map(call => call[0])).toEqual(['interpretation', 'preReleaseBackfill'])
  })

  it('失败要落到页面上（具名码），不显示成「跑了 0 条」', async () => {
    const oxRunner = vi.fn(async () => ({ state: 'failed' as const, task: 'interpretation' as const, failureCode: 'dsh-runtime-unavailable' }))
    const { action } = await mount({ oxRunner })
    await open(action)
    await act(async () => {
      items().find(candidate => candidate.textContent?.includes('丑牛 · 解读'))!.click()
    })
    await act(async () => { await Promise.resolve() })
    expect(document.querySelector('[data-ox-task-receipt]')?.textContent)
      .toContain('dsh-runtime-unavailable')
  })
})
