// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { HALL_STREAM_LIMIT } from '@platform/agent-hall/runtime/hallStreamLog'
import { createSceneTerminal } from './homeSceneTerminal'

function terminalWithGeometry(clientHeight = 40, rowHeight = 20): HTMLDivElement {
  const element = document.createElement('div')
  Object.defineProperty(element, 'clientHeight', { value: clientHeight, configurable: true })
  Object.defineProperty(element, 'scrollHeight', {
    get: () => element.children.length * rowHeight,
    configurable: true
  })
  return element
}

function lines(count: number) {
  return Array.from({ length: count }, (_, index) => ({ tone: 'run', text: `line-${index}` }))
}

describe('首页 zsh 终端：展示真实流水，不按可视高度裁剪', () => {
  it('超出可视高度仍保留全部行：容器可溢出滚动，最新行在最上面', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(30))

    expect(terminal.children).toHaveLength(30)
    expect(terminal.scrollHeight).toBeGreaterThan(terminal.clientHeight)
    expect(terminal.firstElementChild?.textContent).toContain('line-29')
    expect(terminal.lastElementChild?.textContent).toContain('line-0')
  })

  it('seed 不再循环重复填充整屏：给 3 条就画 3 条', () => {
    const terminal = terminalWithGeometry(600)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(3))
    expect(terminal.children).toHaveLength(3)
  })

  it('只按 100 条上限丢最旧行：新行 prepend 在最前，DOM 不无限增长', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(HALL_STREAM_LIMIT + 20))

    expect(HALL_STREAM_LIMIT).toBe(100)
    expect(terminal.children).toHaveLength(100)
    expect(terminal.firstElementChild?.textContent).toContain(`line-${HALL_STREAM_LIMIT + 19}`)
    expect(terminal.lastElementChild?.textContent).toContain('line-20')

    writer.logLine({ tone: 'ok', text: 'new-line' })
    expect(terminal.children).toHaveLength(100)
    expect(terminal.firstElementChild?.textContent).toContain('new-line')
    expect(terminal.lastElementChild?.textContent).toContain('line-21')
  })

  it('容器仍是 overflow:auto（滚动发生在终端内部，面板高度约束不动）', () => {
    const css = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')
    const rule = /(?:^|\n)\.mbh-term \{([^}]*)\}/u.exec(css)
    expect(rule).not.toBeNull()
    expect(rule?.[1]).toContain('overflow: auto')
  })

  it('滚在中间时来新行不跳位：scrollTop 补上一行高度；滚在顶部保持 0', () => {
    const terminal = terminalWithGeometry(40)
    let scrollTop = 80
    Object.defineProperty(terminal, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value },
      configurable: true
    })
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(5))
    // seed 时在顶部，滚到中间。
    scrollTop = 80
    const before = terminal.children.length
    writer.logLine({ tone: 'ok', text: 'incoming' })
    expect(terminal.children.length).toBe(before + 1)
    expect(scrollTop).toBe(100)
    // 读者回到顶部：新行插在最前，保持顶部跟随最新。
    scrollTop = 0
    writer.logLine({ tone: 'ok', text: 'incoming-2' })
    expect(scrollTop).toBe(0)
  })

  it('示例模式经入口参数保留铺满样貌；真实模式（不传）绝不重复', () => {
    const real = terminalWithGeometry(600)
    createSceneTerminal(real, () => '09:00').seed(lines(3))
    expect(real.children).toHaveLength(3)

    const demo = terminalWithGeometry(200)
    createSceneTerminal(demo, () => '09:00').seed(lines(3), { repeatToFill: true })
    expect(demo.children.length).toBeGreaterThan(3)
    expect(demo.children.length).toBeLessThanOrEqual(HALL_STREAM_LIMIT)
    expect(demo.scrollHeight).toBeLessThanOrEqual(202)
  })
})
