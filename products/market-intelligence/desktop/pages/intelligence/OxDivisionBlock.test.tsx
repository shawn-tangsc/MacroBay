// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createOxDivisionMember, type OxDivisionMember } from '@capabilities/event-watch/browser'
import type { CalendarBackfillClient } from '../../shared/ipc/macroCalendarBackfillClient'
import { resolveProductTextKey } from '../../shared/i18n/productTextKey'
import { productText } from '../../shared/i18n/productText'
import { OxDivisionBlock } from './OxDivisionBlock'

/**
 * 情报页右列那块「丑牛事业部」（Chief 2026-12-10 判据②③④⑤）：
 * ② 空态与读失败两句不同；③ 归档默认收起、展开可见、不是删；④ 「补今天缺的」在标题行右侧、点了回条数；
 * ⑤ 成员行 DOM 顺序 名字→职责→药丸→最近动作。
 * ① 宽度不溢出：happy-dom 不算布局（`scrollWidth` 恒 0），真量在无头浏览器里做；这里守的是
 *    「两行态的那几条 CSS 决策还在」——档位与断点写错，两行态就不存在。
 */
let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

const t = (key: string, params: Record<string, string | number> = {}): string =>
  resolveProductTextKey('zh-CN', key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))

const createdAt = '2026-12-10T00:00:00.000Z'
const member = (memberId: string, over: Partial<Parameters<typeof createOxDivisionMember>[0]> = {}): OxDivisionMember =>
  createOxDivisionMember({ memberId, name: `小弟 ${memberId}`, duty: '补时刻', createdAt, ...over })

const backfillText = productText['zh-CN'].pages.intelligence.portal.calendar

function backfillClient(result: { state: 'queued'; enqueued: number } | { state: 'unavailable'; reasonCode: 'read-failed' }) {
  const requestTodayBackfill = vi.fn(async () => result)
  return {
    client: { requestTodayBackfill, requestCalendarBackfill: vi.fn(), readCalendarBackfillState: vi.fn() } as unknown as CalendarBackfillClient,
    requestTodayBackfill
  }
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

async function render(over: Partial<Parameters<typeof OxDivisionBlock>[0]> = {}) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(OxDivisionBlock, {
      locale: 'zh-CN', backfillText,
      readMembers: async () => [], timeOf: () => '09:00',
      ...over
    }))
  })
  await flush()
  return host
}

describe('情报页右列：丑牛事业部', () => {
  it('⑤ 成员行 DOM 顺序：名字 → 职责 → 药丸 → 最近动作', async () => {
    const view = await render({ readMembers: async () => [member('m-1', { status: 'working' })] })
    const row = view.querySelector('.mi-ox-division__row')!
    expect([...row.children].map((child) => child.className.split(' ')[0])).toEqual([
      'mi-ox-division__name', 'mi-ox-division__duty', 'mi-ox-division__pill', 'mi-ox-division__last'
    ])
    expect(row.textContent).toContain('小弟 m-1')
    expect(row.textContent).toContain('补时刻')
    expect(row.textContent).toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionStatusWorking'))
  })

  it('② 空态与读失败是两句不同的话；失败可重试、重试成功就画出来', async () => {
    const empty = await render({ readMembers: async () => [] })
    expect(empty.textContent).toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoMembers'))
    expect(empty.querySelector('[data-members-state="unreadable"]')).toBeNull()

    const readMembers = vi.fn()
      .mockRejectedValueOnce(new Error('ipc-unavailable'))
      .mockResolvedValueOnce([member('m-1')])
    const failed = await render({ readMembers })
    expect(failed.querySelector('[data-members-state="unreadable"]')?.textContent)
      .toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMembersUnreadable'))
    expect(failed.textContent).not.toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionNoMembers'))
    await act(async () => {
      failed.querySelector<HTMLButtonElement>('.mi-ox-division__retry')!.click()
    })
    await flush()
    expect(failed.textContent).toContain('小弟 m-1')
  })

  it('「在干几条」按手上的活数算：一只成员领 3 条 → 3 个在干（不是 1）', async () => {
    const host = await render({ readMembers: async () => [
      member('ox-role-ox-division-fetcher', { name: '铁角', duty: '铁角 · 取证', status: 'working',
        activeTasks: ['a', 'b', 'c'] }),
      member('ox-role-ox-division-checker', { name: '弯角', duty: '弯角 · 校验', status: 'idle' })
    ] })
    expect(host.textContent).toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionWorkingCount',
      { count: 3 }))
  })

  it('③ 归档收进「已归档 · N」默认收起，行还在（展开可见，不是删掉）', async () => {
    const view = await render({
      readMembers: async () => [
        member('m-live', { status: 'working' }),
        member('m-old', { status: 'archived', archivedAt: '2026-12-10T01:00:00.000Z',
          lastActionAt: '2026-11-01T01:00:00.000Z' })
      ]
    })
    const archived = view.querySelector('[data-archived="ox"]') as HTMLDetailsElement
    expect(archived).not.toBeNull()
    // 默认收起：没有 open。
    expect(archived.open).toBe(false)
    expect(archived.querySelector('summary')?.textContent)
      .toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionArchived', { count: 1 }))
    // 行还在，而且带灰行钩子。
    expect(archived.querySelector('.mi-ox-division__rows--archived [data-member="m-old"]')).not.toBeNull()
  })

  it('④ 「补今天缺的」在标题行右侧：点了回「已派 N 条」', async () => {
    const { client, requestTodayBackfill } = backfillClient({ state: 'queued', enqueued: 3 })
    const view = await render({ backfillClient: client })
    const action = view.querySelector('.mi-ox-division__head [data-backfill-today]')
    expect(action).not.toBeNull()
    expect(action!.textContent).toContain(backfillText.details.backfill.todayAction)
    await act(async () => { view.querySelector<HTMLButtonElement>('[data-backfill-today] button')!.click() })
    await flush()
    expect(requestTodayBackfill).toHaveBeenCalledTimes(1)
    expect(view.textContent).toContain('已派 3 条')
  })

  it('默认 5 行，超出收进「还有 N 个」，点了展开', async () => {
    const many = Array.from({ length: 7 }, (_, index) => member(`m-${index}`))
    const view = await render({ readMembers: async () => many })
    expect(view.querySelectorAll('.mi-ox-division__rows > .mi-ox-division__row')).toHaveLength(5)
    const more = view.querySelector<HTMLButtonElement>('.mi-ox-division__more')!
    expect(more.textContent).toContain(t('pages.intelligence.portal.dashboard.workLog.hall.oxDivisionMore', { count: 2 }))
    await act(async () => { more.click() })
    expect(view.querySelectorAll('.mi-ox-division__rows > .mi-ox-division__row')).toHaveLength(7)
  })

  it('① 两行态的 CSS 决策还在：≤1080 断点、两行 areas、row-gap 4、每段可省略', () => {
    const css = readFileSync(resolve(process.cwd(),
      'products/market-intelligence/desktop/pages/intelligence/oxDivisionBlock.css'), 'utf8')
    const twoLine = /@media \(max-width: 1080px\) \{([\s\S]*?)\n\}/u.exec(css)?.[1] ?? ''
    expect(twoLine).toContain("'name pill'")
    expect(twoLine).toContain("'duty last'")
    expect(twoLine).toContain('row-gap: 4px')
    // 单行态是五段（名字/职责/药丸/最近动作），栏宽由日历卡决定。
    expect(css).toContain("grid-template-areas: 'name duty pill last'")
    // 每一段都能收：不给 min-width:0 的话，grid 子项会被内容顶出右列。
    expect(css).toMatch(/\.mi-ox-division__duty \{[^}]*min-width: 0/u)
    expect(css).toMatch(/\.mi-ox-division__last \{[^}]*min-width: 0/u)
    expect(css).toMatch(/\.mi-ox-division__last \{[^}]*text-overflow: ellipsis/u)
  })
})
