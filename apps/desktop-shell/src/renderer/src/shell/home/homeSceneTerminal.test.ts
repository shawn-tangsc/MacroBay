// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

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
  // 倒序展示：最新在上（line-(count-1)）→ 最旧在下（line-0）。
  return Array.from({ length: count }, (_, index) => ({ text: `line-${count - 1 - index}` }))
}

describe('首页 zsh 终端：展示真实流水，不按可视高度裁剪', () => {
  it('超出可视高度仍保留全部行：容器可溢出滚动，最新行在上、越往下越旧', () => {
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

  it('行数由上层分页控制：传入多少行就铺多少行，新行从顶部进入', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(120))

    expect(terminal.children).toHaveLength(120)
    expect(terminal.firstElementChild?.textContent).toContain('line-119')
    expect(terminal.lastElementChild?.textContent).toContain('line-0')

    writer.logLine({ text: 'new-line' })
    expect(terminal.children).toHaveLength(121)
    expect(terminal.firstElementChild?.textContent).toContain('new-line')
    expect(terminal.lastElementChild?.textContent).toContain('line-0')
  })

  it('容器仍是 overflow:auto（滚动发生在终端内部，面板高度约束不动）', () => {
    const css = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')
    const rule = /(?:^|\n)\.mbh-term \{([^}]*)\}/u.exec(css)
    expect(rule).not.toBeNull()
    expect(rule?.[1]).toContain('overflow: auto')
  })

  it('实时新行从顶部进入：停在顶部跟随最新，滚下去看旧行时补回高度保持视口', () => {
    const terminal = terminalWithGeometry(40)
    let scrollTop = 0
    Object.defineProperty(terminal, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value },
      configurable: true
    })
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(5))
    expect(scrollTop).toBe(0)
    writer.logLine({ text: 'incoming' })
    expect(terminal.children.length).toBe(6)
    expect(terminal.firstElementChild?.textContent).toContain('incoming')
    expect(terminal.lastElementChild?.textContent).toContain('line-0')
    expect(scrollTop).toBe(0)
    // 滚下去看旧行：新行从顶部进入，补回新增高度保持当前行。
    scrollTop = 40
    writer.logLine({ text: 'incoming-2' })
    expect(terminal.children.length).toBe(7)
    expect(terminal.firstElementChild?.textContent).toContain('incoming-2')
    expect(scrollTop).toBe(60)
  })

  it('向下翻页：更早的行追加在底部，不改变当前视口；新行 prepend 在顶部并补高度', () => {
    const terminal = terminalWithGeometry(40)
    let scrollTop = 40
    Object.defineProperty(terminal, 'scrollTop', {
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value },
      configurable: true
    })
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.seed(lines(6))
    scrollTop = 40
    writer.append([{ text: 'older-0' }, { text: 'older-1' }])
    expect(terminal.children).toHaveLength(8)
    expect(terminal.firstElementChild?.textContent).toContain('line-5')
    expect(terminal.lastElementChild?.textContent).toContain('older-1')
    expect(terminal.children[6]?.textContent).toContain('older-0')
    expect(scrollTop).toBe(40)

    writer.prepend([{ text: 'newer-0' }])
    expect(terminal.children).toHaveLength(9)
    expect(terminal.firstElementChild?.textContent).toContain('newer-0')
    expect(scrollTop).toBe(60)
  })

  it('只画传入的行，绝不重复填充', () => {
    const real = terminalWithGeometry(600)
    createSceneTerminal(real, () => '09:00').seed(lines(3))
    expect(real.children).toHaveLength(3)
  })
})

describe('首页 zsh 终端：最终配色（标题段身份色 / 结果段中性 / 失败词红 600 / 采集例行灰）', () => {
  const colorAttr = (element: Element | null): string => element?.getAttribute('style') ?? ''

  it('标题段用角色身份色，结果段中性，失败词单独成段；文本逐字不变', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({
      text: '子鼠 · 行情观察台 · 行情观察 · 失败',
      roleColor: 'sky',
      parts: [
        { kind: 'title', text: '子鼠 · 行情观察台 · 行情观察' },
        { kind: 'result', text: ' · ' },
        { kind: 'failure', text: '失败' }
      ]
    })
    const row = terminal.firstElementChild as HTMLElement
    expect(row.textContent).toBe('09:00 子鼠 · 行情观察台 · 行情观察 · 失败')
    expect(row.querySelector('.mbh-row__time')?.textContent).toBe('09:00')
    const title = row.querySelector('.mbh-row__title')
    expect(colorAttr(title)).toMatch(/#0ea5e9|rgb\(14,\s*165,\s*233\)/iu)
    expect([...row.querySelectorAll('.mbh-row__result')].map((node) => node.textContent).join('')).toBe(' · ')
    expect([...row.querySelectorAll('.mbh-row__failure')].map((node) => node.textContent)).toEqual(['失败'])
    expect(row.classList.contains('is-routine')).toBe(false)
    expect(row.classList.contains('is-unknown')).toBe(false)
  })

  it('定时采集整行 routine 灰：is-routine、无标题身份色；失败词仍单独标红', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({
      text: '申猴 · 定时采集 · CoinDesk RSS · 失败 · feed unreachable',
      routine: true,
      parts: [
        { kind: 'result', text: '申猴 · 定时采集 · CoinDesk RSS · ' },
        { kind: 'failure', text: '失败' },
        { kind: 'result', text: ' · feed unreachable' }
      ]
    })
    const row = terminal.firstElementChild as HTMLElement
    expect(row.classList.contains('is-routine')).toBe(true)
    expect(row.classList.contains('is-unknown')).toBe(false)
    expect(row.querySelectorAll('.mbh-row__title')).toHaveLength(0)
    expect([...row.querySelectorAll('.mbh-row__failure')].map((node) => node.textContent)).toEqual(['失败'])
  })

  it('未知角色/解不出标题的行走 is-unknown；渲染层不搜词，普通文字含「失败」也不标红', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({ text: '普通内容成功与失败' })
    const row = terminal.firstElementChild as HTMLElement
    expect(row.classList.contains('is-unknown')).toBe(true)
    expect(row.querySelector('.mbh-row__failure')).toBeNull()
    expect(row.querySelector('.mbh-row__title')).toBeNull()
  })

  it('规则拒收行带 is-wrap 允许折行；其它行不加', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({
      text: '白尾 · 新闻分析 · 已拒收 · 事件已过时效，按规则不解读、也不推送。',
      wrap: true,
      parts: [
        { kind: 'title', text: '白尾 · 新闻分析' },
        { kind: 'result', text: ' · 已拒收 · 事件已过时效，按规则不解读、也不推送。' }
      ]
    })
    writer.logLine({ text: '普通行' })
    const rows = [...terminal.children] as HTMLElement[]
    expect(rows[1]?.classList.contains('is-wrap')).toBe(true)
    expect(rows[0]?.classList.contains('is-wrap')).toBe(false)
    const css = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')
    expect(css).toMatch(/\.mbh-term \.mbh-row\.is-wrap[^{]*\{[^}]*white-space: pre-wrap[^}]*overflow-wrap: anywhere/)
  })

  it('分段拼不回原文按纯文本渲染、不染色（即使带了 roleColor/失败段）', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({
      text: '原文整行',
      roleColor: 'sky',
      parts: [{ kind: 'title', text: '拼不回' }, { kind: 'failure', text: '失败' }]
    })
    const row = terminal.firstElementChild as HTMLElement
    expect(row.textContent).toBe('09:00 原文整行')
    expect(row.querySelector('.mbh-row__title')).toBeNull()
    expect(row.querySelector('.mbh-row__failure')).toBeNull()
  })

  it('一行最多三种颜色：只有标题段内联身份色与失败词类，结果段不额外上色', () => {
    const terminal = terminalWithGeometry(40)
    const writer = createSceneTerminal(terminal, () => '09:00')
    writer.logLine({
      text: '子鼠 · 行情观察台 · 行情观察 · 失败',
      roleColor: 'sky',
      parts: [
        { kind: 'title', text: '子鼠 · 行情观察台 · 行情观察' },
        { kind: 'result', text: ' · ' },
        { kind: 'failure', text: '失败' }
      ]
    })
    const row = terminal.firstElementChild as HTMLElement
    expect(row.querySelectorAll('[style]')).toHaveLength(1)
    expect(row.querySelectorAll('.mbh-row__title')).toHaveLength(1)
    expect(row.querySelectorAll('.mbh-row__failure')).toHaveLength(1)
    expect([...row.querySelectorAll('.mbh-row__result')].every((node) => (node.getAttribute('style') ?? '') === '')).toBe(true)
  })

  it('首页三个终端 token/类存在，类别色 --mbh-cat-* 不再落地，失败词字重 600', () => {
    const css = readFileSync(join(import.meta.dirname, 'home.css'), 'utf8')
    expect(css).toContain('--mbh-term-routine: #8e8e8e')
    expect(css).toContain('--mbh-term-unknown: var(--mbh-text-term)')
    expect(css).toContain('--mbh-text-term: #b7c0e0')
    expect(css).toContain('--mbh-term-failure: #ff5c6c')
    expect(css).not.toContain('--mbh-cat-')
    expect(css).toMatch(/\.mbh-term \.mbh-row\.is-routine[^{]*\{[^}]*var\(--mbh-term-routine\)/)
    expect(css).toMatch(/\.mbh-term \.mbh-row\.is-unknown[^{]*\{[^}]*var\(--mbh-term-unknown\)/)
    expect(css).toMatch(/\.mbh-term \.mbh-row \.mbh-row__time[^{]*\{[^}]*var\(--mbh-text-term-dim\)/)
    expect(css).toMatch(/\.mbh-term \.mbh-row \.mbh-row__failure[^{]*\{[^}]*color: var\(--mbh-term-failure\)[^}]*font-weight: 600/)
  })

  it('渲染层源码不搜「失败」/`failed` 词表：分段只由 kind 决定', () => {
    const source = readFileSync(join(import.meta.dirname, 'homeSceneTerminal.ts'), 'utf8')
    expect(source).not.toMatch(/失败|failed/iu)
    expect(source).not.toContain('data-category')
    expect(source).not.toContain('--mbh-cat-')
  })
})


describe('§9.18 行时间按发生时刻', () => {
  it('line.time 优先于注入的 now()：回放历史不显示成现在', () => {
    const terminal = document.createElement('div')
    const writer = createSceneTerminal(terminal, () => 'NOW')
    writer.seed([{ text: '旧动作', time: '12-17 10:00' }])
    expect(terminal.querySelector('.mbh-row__time')?.textContent).toBe('12-17 10:00')
    expect(terminal.textContent).not.toContain('NOW')
  })
})
