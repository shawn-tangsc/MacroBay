// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { subscribeHallTaskDetail } from '@platform/agent-hall/desktop/taskDetailOpener'
import { DogDetailLatestAnalysis } from './DogDetailLatestAnalysis'

/**
 * 「最近分析结论」卡（2026-12-25 规格 v2 §4/§5）：
 * 头部（状态灯 + 唯一 h2 + 结论时刻）、正文原文、底部来源/状态词；九种状态各自走对平台组件。
 */
const row = (workKey: string, status: string, occurredAt: string, seq: number) => ({
  workKey, status, occurredAt, seq, actorKey: 'zodiac-dog', eventKind: 'ai-action', titleKey: 'x', titleParams: {}
})
const detail = (paragraphs: readonly string[], extra: Readonly<Record<string, unknown>> = {}) => ({
  state: 'available',
  detail: {
    workKey: 'x', items: [], bodyState: 'ok',
    analysisBody: { paragraphs, triggerReason: '资金费率结算点快评' },
    ...extra
  }
})

const globals = window as unknown as { platform?: unknown }
const originalPlatform = globals.platform
let root: Root | undefined
let host: HTMLElement | undefined

async function mount(rows: readonly unknown[], details: Readonly<Record<string, unknown>> = {}): Promise<HTMLElement> {
  globals.platform = {
    agentHall: {
      list: vi.fn(async () => ({ state: 'available', page: { items: rows } })),
      detail: vi.fn(async (workKey: string) => details[workKey] ?? { state: 'unavailable' })
    }
  }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ShellTimeZoneProvider, {
        timeZone: 'UTC',
        children: createElement('div', { className: 'zd-root' }, createElement(DogDetailLatestAnalysis))
      })
    }))
  })
  await act(async () => { await Promise.resolve() })
  return host
}

afterEach(async () => {
  if (root !== undefined) await act(async () => { root!.unmount() })
  host?.remove()
  root = undefined
  host = undefined
  globals.platform = originalPlatform
})

describe('戌狗详情「最近分析结论」卡', () => {
  it('有结论：唯一 h2 + 结论时刻 + 原文逐段 + 底部触发来源；状态灯 ok', async () => {
    const node = await mount([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail(['第一段结论。', '第二段结论。'])
    })
    const panel = node.querySelector('#m-latest')!
    expect(panel.classList.contains('panel')).toBe(true)
    const heads = panel.querySelectorAll('h2')
    expect(heads).toHaveLength(1)
    expect(heads[0]!.textContent).toContain('最近分析结论')
    expect(panel.querySelector('.panel-h .meta')?.textContent).toContain('2026-12-25 05:30')
    expect([...panel.querySelectorAll('.la-body .la-paragraph')].map((p) => p.textContent)).toEqual(['第一段结论。', '第二段结论。'])
    expect(panel.querySelector('.la-footer')?.textContent).toBe('触发来源：资金费率结算点快评')
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('ok')
    // 正文区是唯一可交互入口：原生 button，带可访问名与 aria-haspopup；标题区不是按钮。
    const buttons = panel.querySelectorAll('button')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.className).toContain('la-body')
    expect(buttons[0]!.getAttribute('type')).toBe('button')
    expect(buttons[0]!.getAttribute('aria-label')).toBe('打开这条分析记录的详情')
    expect(buttons[0]!.getAttribute('aria-haspopup')).toBe('dialog')
    expect(buttons[0]!.contains(heads[0]!)).toBe(false)
    expect(panel.querySelector('.la-footer')?.closest('button')).toBe(buttons[0])
  })

  it('点击正文区打开当前展示记录的殿详情（workKey + 触发点）', async () => {
    const node = await mount([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail(['一段结论。'])
    })
    const button = node.querySelector<HTMLButtonElement>('#m-latest .la-body')!
    const opened: Array<{ workKey: string; returnFocusTo?: HTMLElement | null }> = []
    const off = subscribeHallTaskDetail((request) => { opened.push(request) })
    try {
      await act(async () => { button.click() })
      expect(opened).toHaveLength(1)
      expect(opened[0]!.workKey).toBe('run:new')
      expect(opened[0]!.returnFocusTo).toBe(button)
    } finally {
      off()
    }
  })

  it('没有 triggerReason：整行不画，不印空标签', async () => {
    const node = await mount([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail(['一段话'], { analysisBody: { paragraphs: ['一段话'] } })
    })
    expect(node.querySelector('#m-latest .la-footer')).toBeNull()
  })

  it('最新一次运行中且有上一条：显示上一条（用它自己的时刻）+ warn + 底部状态词', async () => {
    const node = await mount(
      [
        row('run:run', 'running', '2026-12-25T06:00:00.000Z', 20),
        row('run:prev', 'succeeded', '2026-12-25T05:30:00.000Z', 10)
      ],
      { 'run:prev': detail(['上一条结论。']) }
    )
    const panel = node.querySelector('#m-latest')!
    expect(panel.querySelector('.panel-h .meta')?.textContent).toContain('2026-12-25 05:30')
    expect(panel.querySelector('.la-body')?.textContent).toContain('上一条结论。')
    expect(panel.querySelector('.la-footer')?.textContent).toBe('触发来源：资金费率结算点快评 · 分析进行中…')
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('warn')
    // 打开的是当前展示的上一条记录，不是最新那次运行中的。
    const opened: string[] = []
    const off = subscribeHallTaskDetail((request) => { opened.push(request.workKey) })
    try {
      await act(async () => { panel.querySelector<HTMLButtonElement>('.la-body')!.click() })
      expect(opened).toEqual(['run:prev'])
    } finally {
      off()
    }
  })

  it('最新一次失败且有上一条：保留上一条 + 状态词「最近一次运行失败」', async () => {
    const node = await mount(
      [
        row('run:bad', 'failed', '2026-12-25T06:00:00.000Z', 20),
        row('run:prev', 'succeeded', '2026-12-25T05:30:00.000Z', 10)
      ],
      { 'run:prev': detail(['上一条结论。']) }
    )
    expect(node.querySelector('#m-latest .la-footer')?.textContent).toBe('触发来源：资金费率结算点快评 · 最近一次运行失败')
    expect(node.querySelector('#m-latest [data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('warn')
    const opened: string[] = []
    const off = subscribeHallTaskDetail((request) => { opened.push(request.workKey) })
    try {
      await act(async () => { node.querySelector<HTMLButtonElement>('#m-latest .la-body')!.click() })
      expect(opened).toEqual(['run:prev'])
    } finally {
      off()
    }
  })

  it('运行中且没有上一条：平台 LoadingState（分析进行中…），不显示时刻/底部行', async () => {
    const node = await mount([row('run:run', 'running', '2026-12-25T06:00:00.000Z', 20)], {})
    const panel = node.querySelector('#m-latest')!
    expect(panel.querySelector('.loading-state')?.textContent).toContain('分析进行中…')
    expect(panel.querySelector('.la-body')).toBeNull()
    expect(panel.querySelector('.panel-h .meta')).toBeNull()
    expect(panel.querySelector('.la-footer')).toBeNull()
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('muted')
  })

  it('还没有运行：平台空态（还没有分析结论），无动作、muted', async () => {
    const node = await mount([], {})
    const panel = node.querySelector('#m-latest')!
    expect(panel.querySelector('.state-view--empty')?.textContent).toContain('还没有分析结论')
    expect(panel.querySelector('.state-view--empty')?.textContent).toContain('下一次触发或资金费率结算点后会出结论')
    expect(panel.querySelector('button')).toBeNull()
    expect(panel.querySelector('.la-body')).toBeNull()
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('muted')
  })

  it('最新一次失败且没有上一条：平台空态（最近一次分析失败），无动作、warn', async () => {
    const node = await mount([row('run:bad', 'failed', '2026-12-25T06:00:00.000Z', 20)], {})
    const panel = node.querySelector('#m-latest')!
    expect(panel.querySelector('.state-view--empty')?.textContent).toContain('最近一次分析失败')
    expect(panel.querySelector('button')).toBeNull()
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('warn')
  })

  it('最新一次成功但正文过期：平台空态写「读不到了」，不是「没有结论」，warn', async () => {
    const node = await mount([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail([], { bodyState: 'expired', analysisBody: undefined })
    })
    const panel = node.querySelector('#m-latest')!
    expect(panel.querySelector('.state-view--empty')?.textContent).toContain('分析结论读不到了')
    expect(panel.querySelector('.state-view--empty')?.textContent).toContain('保留期')
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('warn')
  })

  it('最新一次成功但没有留下结论：平台空态写「没有留下结论」，warn', async () => {
    const node = await mount([row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)], {
      'run:new': detail([], { analysisBody: { paragraphs: [] } })
    })
    const panel = node.querySelector('#m-latest')!
    expect(panel.querySelector('.state-view--empty')?.textContent).toContain('最近一次分析没有留下结论')
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('warn')
  })

  it('读失败：平台 StateView error + 重试（重试只重读数据），bad', async () => {
    const list = vi.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ state: 'available', page: { items: [row('run:new', 'succeeded', '2026-12-25T05:30:00.000Z', 10)] } })
    globals.platform = {
      agentHall: {
        list,
        detail: vi.fn(async () => detail(['重试后的结论。']))
      }
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ShellLanguageProvider, {
        language: 'zh-CN',
        children: createElement(ShellTimeZoneProvider, {
          timeZone: 'UTC',
          children: createElement('div', { className: 'zd-root' }, createElement(DogDetailLatestAnalysis))
        })
      }))
    })
    await act(async () => { await Promise.resolve() })
    const panel = host.querySelector('#m-latest')!
    expect(panel.querySelector('.state-view--error')?.textContent).toContain('分析结论没读到')
    expect(panel.querySelector('[data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('bad')
    const retry = panel.querySelector('button')
    expect(retry).not.toBeNull()
    await act(async () => { retry!.click() })
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('#m-latest .la-body')?.textContent).toContain('重试后的结论。')
    expect(list).toHaveBeenCalledTimes(2)
  })
})
