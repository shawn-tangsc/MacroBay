// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import { DogDetailWorkLog } from './DogDetailWorkLog'

const mounted: { root: ReturnType<typeof createRoot>; host: HTMLElement }[] = []
const originalPlatform = (window as unknown as { platform?: unknown }).platform

afterEach(async () => {
  for (const item of mounted.splice(0)) {
    await act(async () => { item.root.unmount() })
    item.host.remove()
  }
  ;(window as unknown as { platform?: unknown }).platform = originalPlatform
})

async function render(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(DogDetailWorkLog)
    }) as ReactElement)
  })
  mounted.push({ root, host })
  return host
}

function stubHall(handlers: Readonly<{
  list: (input?: unknown) => Promise<unknown>
  copy?: (input?: unknown) => Promise<unknown>
}>): void {
  ;(window as unknown as { platform?: unknown }).platform = { agentHall: handlers }
}

const NOW = Date.now()
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString()
const item = (overrides: Record<string, unknown>): Record<string, unknown> => ({
  seq: 1,
  workKey: 'run:1',
  revision: 1,
  actorKey: 'zodiac-dog',
  moduleId: 'funding-rate',
  eventKind: 'work',
  status: 'succeeded',
  titleKey: 'pages.intelligence.portal.dashboard.workLog.title.dog.aiAction',
  titleParams: { object: 'BTC 永续 · 费率 +0.0075%' },
  occurredAt: at(1),
  recordedAt: at(1),
  bodyState: 'ok',
  detailRef: {},
  ...overrides
})
const pageOf = (items: readonly unknown[]) => ({ state: 'available', page: { items } })

describe('戌狗详情页工作记录块：只读、真实字段、三态', () => {
  it('正常：按时间倒序、触发/状态/摘要真实字段；行不是按钮；5 条时列表可滚动聚焦', async () => {
    const list = vi.fn(async (_input?: unknown) => pageOf([
      item({ seq: 3, workKey: 'run:3', occurredAt: at(3), status: 'recorded', titleParams: { object: 'BTC 永续 · 强平嫌疑 -1.8%' }, summary: undefined }),
      item({ seq: 1, workKey: 'run:1', occurredAt: at(1), summary: '正费率：多头付给空头；可去驾驶舱「成本」段核对' }),
      item({ seq: 2, workKey: 'run:2', occurredAt: at(2), status: 'running', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.dog.ruleTrigger', titleParams: { object: 'ETH 永续 · 持仓 58.2 亿美元 +2.4%' }, summary: '24 小时持仓在加；可去驾驶舱「持仓」段核对' }),
      item({ seq: 4, workKey: 'run:4', occurredAt: at(4), status: 'abandoned', titleKey: undefined, titleParams: { object: '对象四' }, summary: '摘要四' }),
      item({ seq: 5, workKey: 'run:5', occurredAt: at(5), status: 'refused', summary: '摘要五' })
    ]))
    stubHall({ list })
    const host = await render()
    expect(list).toHaveBeenCalledWith({ actorKeys: ['zodiac-dog'], reportableOnly: true, limit: 20 })
    const rows = [...host.querySelectorAll('.wl-row')]
    expect(rows).toHaveLength(5)
    expect(host.querySelector('.zd-worklog__title')?.textContent).toBe('工作记录')
    expect(host.querySelector('.zd-worklog [data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('ok')
    expect(rows[0]!.querySelector('.wl-object')?.textContent).toBe('BTC 永续 · 费率 +0.0075%')
    expect(rows[0]!.querySelector('.wl-trigger')?.textContent).toBe('AI 研判')
    expect(rows[0]!.querySelector('.wl-status')?.textContent).toBe('已完成')
    expect(rows[0]!.querySelector('.wl-summary')?.textContent).toContain('正费率')
    expect(rows[1]!.querySelector('.wl-trigger')?.textContent).toBe('规则触发')
    expect(rows[1]!.querySelector('.wl-status')?.textContent).toBe('进行中')
    expect(rows[2]!.querySelector('.wl-line2')?.querySelector('.wl-summary')).toBeNull()
    expect(rows[2]!.querySelector('.wl-trigger')?.textContent).toBe('AI 研判')
    expect(rows[3]!.querySelector('.wl-trigger')).toBeNull()
    expect(rows[3]!.querySelector('.wl-status')?.textContent).toBe('已停止')
    expect(rows[4]!.querySelector('.wl-status')?.textContent).toBe('已拒绝')
    // 行不是按钮、不可聚焦；整块只有列表容器可聚焦
    expect(host.querySelector('.zd-worklog__list')?.getAttribute('tabindex')).toBe('0')
    for (const row of rows) {
      expect(row.tagName).toBe('LI')
      expect(row.getAttribute('tabindex')).toBeNull()
      expect(row.getAttribute('role')).toBeNull()
      expect(row.querySelector('button, a')).toBeNull()
    }
    // 摘要缺：第二行只留触发词；对象/摘要全文仍在 DOM 与 title 里
    const summary = rows[0]!.querySelector('.wl-summary')!
    expect(summary.getAttribute('title')).toBe(summary.textContent)
    expect(rows[0]!.querySelector('.wl-object')?.getAttribute('title')).toBe('BTC 永续 · 费率 +0.0075%')
  })

  it('当天只写 HH:MM；跨天两行 MM-DD + HH:MM；非法时刻写 —', async () => {
    stubHall({
      list: async () => pageOf([
        item({ seq: 1, workKey: 'run:1', occurredAt: at(1) }),
        item({ seq: 2, workKey: 'run:2', occurredAt: new Date(NOW - 26 * 3_600_000).toISOString() }),
        item({ seq: 3, workKey: 'run:3', occurredAt: 'not-a-time', recordedAt: 'still-not-a-time' })
      ])
    })
    const host = await render()
    const rows = [...host.querySelectorAll('.wl-row')]
    expect(rows[0]!.querySelector('.wl-time')?.textContent).toMatch(/^\d{2}:\d{2}$/u)
    const cross = rows[1]!.querySelector('.wl-time')
    expect(cross?.querySelectorAll('span')).toHaveLength(2)
    expect(cross?.querySelectorAll('span')[0]?.textContent).toMatch(/^\d{2}-\d{2}$/u)
    expect(cross?.querySelectorAll('span')[1]?.textContent).toMatch(/^\d{2}:\d{2}$/u)
    expect(rows[2]!.querySelector('.wl-time')?.textContent).toBe('—')
    // 3 条时不溢出，列表容器不抢焦点
    expect(host.querySelector('.zd-worklog__list')?.getAttribute('tabindex')).toBeNull()
  })

  it('加载：平台 LoadingState，标题保留、无旧记录；空：StateView 空态，不写成读失败', async () => {
    stubHall({ list: () => new Promise(() => undefined) })
    const loading = await render()
    expect(loading.querySelector('.zd-worklog__title')?.textContent).toBe('工作记录')
    expect(loading.querySelector('.zd-worklog [data-loading-state]')).not.toBeNull()
    expect(loading.querySelectorAll('.wl-row')).toHaveLength(0)
    expect(loading.querySelector('.zd-worklog [data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('muted')

    stubHall({ list: async () => pageOf([]) })
    const empty = await render()
    expect(empty.querySelector('.zd-worklog .state-view--empty')).not.toBeNull()
    expect(empty.textContent).toContain('这段时间没有工作记录')
    expect(empty.textContent).toContain('戌狗跑过的工作会出现在这里')
    expect(empty.querySelector('.zd-worklog .state-view--error')).toBeNull()
    expect(empty.querySelector('.zd-worklog [data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('muted')
  })

  it('读失败：StateView 错误态 + 重试；重试成功切回列表', async () => {
    const list = vi.fn()
      .mockRejectedValueOnce(new Error('bridge failed'))
      .mockResolvedValueOnce(pageOf([item({ seq: 1, workKey: 'run:1' })]))
    stubHall({ list })
    const host = await render()
    expect(host.querySelector('.zd-worklog .state-view--error')).not.toBeNull()
    expect(host.textContent).toContain('工作记录没读到')
    expect(host.querySelector('.zd-worklog [data-card-status-light]')?.getAttribute('data-card-status-light')).toBe('bad')
    const retry = host.querySelector<HTMLButtonElement>('.zd-worklog .state-view--error button')
    expect(retry).not.toBeNull()
    await act(async () => {
      retry!.click()
      await Promise.resolve()
    })
    expect(list).toHaveBeenCalledTimes(2)
    expect(host.querySelectorAll('.wl-row')).toHaveLength(1)
    expect(host.querySelector('.zd-worklog .state-view--error')).toBeNull()
  })

  it('对象缺 titleParams.object 时用 copy 完整标题；copy 失败算读失败', async () => {
    const copy = vi.fn(async (_input: unknown) => ({ state: 'available', texts: ['合约赌坊 · 对象未提供'] }))
    stubHall({
      list: async () => pageOf([item({ titleParams: {}, summary: '这次没有读到费率读数。' })]),
      copy
    })
    const host = await render()
    expect(host.querySelector('.wl-object')?.textContent).toBe('合约赌坊 · 对象未提供')
    expect(copy).toHaveBeenCalledTimes(1)
    expect(copy.mock.calls[0]![0]).toMatchObject({
      language: 'zh-CN',
      requests: [{ params: { object: '对象未提供' } }]
    })

    stubHall({
      list: async () => pageOf([item({ titleParams: {} })]),
      copy: async () => { throw new Error('copy failed') }
    })
    const failed = await render()
    expect(failed.querySelector('.zd-worklog .state-view--error')).not.toBeNull()
  })

  it('最多渲染 20 条；超长对象/摘要单行省略的样式在详情 CSS 中', async () => {
    const items = Array.from({ length: 25 }, (_, index) => item({
      seq: index + 1,
      workKey: `run:${index + 1}`,
      occurredAt: at(index + 1),
      titleParams: { object: `很长的对象名称 ${index + 1}` },
      summary: `很长的摘要 ${index + 1}`
    }))
    stubHall({ list: async () => pageOf(items) })
    const host = await render()
    expect(host.querySelectorAll('.wl-row')).toHaveLength(20)
    expect(host.querySelector('.wl-object')?.textContent).toBe('很长的对象名称 1')
    const css = readFileSync(join(import.meta.dirname, 'dogDetailExtra.css'), 'utf8')
    expect(css).toMatch(/\.zd-root \.wl-object\s*\{[^}]*text-overflow:\s*ellipsis/u)
    expect(css).toMatch(/\.zd-root \.wl-summary\s*\{[^}]*text-overflow:\s*ellipsis/u)
    expect(css).not.toMatch(/\.zd-root \.wl-row\s*\{[^}]*cursor:\s*pointer/u)
    expect(css).toMatch(/\.zd-root \.zd-worklog__list\s*\{[^}]*max-height:\s*130px/u)
    expect(css).toMatch(/\.zd-root \.zd-worklog__list\s*\{[^}]*overflow-y:\s*auto/u)
    expect(css).toMatch(/\.zd-root \.wl-row\s*\{[^}]*min-height:\s*38px/u)
  })
})
