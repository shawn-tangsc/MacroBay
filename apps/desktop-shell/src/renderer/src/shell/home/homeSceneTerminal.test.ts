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
  return Array.from({ length: count }, (_, index) => ({ category: 'analysis' as const, text: `line-${index}` }))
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

    writer.logLine({ category: 'collect', text: 'new-line' })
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
    writer.logLine({ category: 'collect', text: 'incoming' })
    expect(terminal.children.length).toBe(before + 1)
    expect(scrollTop).toBe(100)
    // 读者回到顶部：新行插在最前，保持顶部跟随最新。
    scrollTop = 0
    writer.logLine({ category: 'collect', text: 'incoming-2' })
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

describe('首页 zsh 终端：整行类别色 + 只有 danger 段标红', () => {
  it('分段拼回原文；row 带 data-category，只有 danger 段是 .mbh-row-danger', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({
      category: 'analysis',
      text: '子鼠 · 行情观察 · 失败',
      segments: [{ text: '子鼠 · 行情观察 · ' }, { text: '失败', danger: true }]
    })
    const row = terminal.firstElementChild as HTMLElement
    expect(row.dataset.category).toBe('analysis')
    expect(row.textContent).toBe('09:00 子鼠 · 行情观察 · 失败')
    expect([...row.querySelectorAll('.mbh-row-danger')].map((node) => node.textContent)).toEqual(['失败'])
  })

  it('渲染层不搜词：普通文字含「失败」也不标红；分段拼不回原文按纯文本渲染不染色', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({ category: 'other', text: '普通内容成功与失败' })
    writer.logLine({
      category: 'analysis',
      text: '原文整行',
      segments: [{ text: '拼不回', danger: true }]
    })
    const rows = [...terminal.querySelectorAll('.mbh-row')]
    // 最新在上：rows[0] 是后写的「原文整行」，rows[1] 是含「失败」二字的普通行。
    expect(rows[0]?.textContent).toBe('09:00 原文整行')
    expect(rows[1]?.textContent).toBe('09:00 普通内容成功与失败')
    expect(rows[0]?.querySelector('.mbh-row-danger')).toBeNull()
    expect(rows[1]?.querySelector('.mbh-row-danger')).toBeNull()
    expect(rows[1]?.getAttribute('data-category')).toBe('other')
  })

  it('类别色 token 与危险色都在首页变量区，行按 data-category 上色', () => {
    const css = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')
    for (const name of ['collect', 'analysis', 'content', 'channel', 'coordination', 'other', 'danger']) {
      expect(css).toContain(`--mbh-cat-${name}`)
    }
    expect(css).toMatch(/\.mbh-term \.mbh-row\[data-category='collect'\][^{]*\{[^}]*var\(--mbh-cat-collect\)/)
    expect(css).toMatch(/\.mbh-term \.mbh-row-danger[^{]*\{[^}]*var\(--mbh-cat-danger\)/)
  })

  it('渲染层源码不搜「失败」/`failed` 词表：分段只由 danger 标记决定', () => {
    const source = readFileSync(join(import.meta.dirname, 'homeSceneTerminal.ts'), 'utf8')
    expect(source).not.toMatch(/失败|failed/iu)
  })
})
