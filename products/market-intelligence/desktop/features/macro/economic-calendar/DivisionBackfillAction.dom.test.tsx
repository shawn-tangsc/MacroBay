// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { productText } from '../../../shared/i18n/productText'
import type { CalendarBackfillClient } from '../../../shared/ipc/macroCalendarBackfillClient'
import { DivisionBackfillAction } from './DivisionBackfillAction'

/**
 * **「补今天缺的」**（用户 2026-12-10；Chief 判据 ⑥）：数字是**实际入队条数**，为 0 写「今天没有缺的」。
 *
 * 这一条同时钉住「拿『今天缺几条』冒充」：界面那个数就是假客户端回来的 `enqueued`，
 * 组件自己不去数事件——数事件是主进程那一侧的事，两处各数一次必然对不上。
 */
const text = productText['zh-CN'].pages.intelligence.portal.calendar

function clientOf(enqueued: number | 'unavailable'): CalendarBackfillClient & {
  requestTodayBackfill: ReturnType<typeof vi.fn>
} {
  return {
    requestTodayBackfill: vi.fn(async () => enqueued === 'unavailable'
      ? { state: 'unavailable' as const, reasonCode: 'read-failed' as const }
      : { state: 'queued' as const, enqueued }),
    readCalendarBackfillState: vi.fn(),
    requestCalendarBackfill: vi.fn()
  } as never
}

async function render(client: CalendarBackfillClient) {
  document.body.innerHTML = ''
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<DivisionBackfillAction client={client} text={text} />))
  return host
}

const clickAction = async (host: HTMLElement): Promise<void> => {
  await act(async () => { host.querySelector('button')!.click() })
}

it('实际入队 3 条 → 写「已派 3 条」', async () => {
  const client = clientOf(3)
  const host = await render(client)
  await clickAction(host)
  expect(client.requestTodayBackfill).toHaveBeenCalledTimes(1)
  expect(host.textContent).toContain(text.details.backfill.todayResult.replace('{count}', '3'))
})

it('为 0 → 「今天没有缺的」，不说「已派 0 条」', async () => {
  const host = await render(clientOf(0))
  await clickAction(host)
  expect(host.textContent).toContain(text.details.backfill.todayEmpty)
  expect(host.textContent).not.toContain(text.details.backfill.todayResult.replace('{count}', '0'))
})

it('读失败 → 不显示任何计数（拿不到数就没有数，不写 0 条）', async () => {
  const host = await render(clientOf('unavailable'))
  await clickAction(host)
  expect(host.querySelector('[data-backfill-today] .mi-calendar-backfill__state')).toBeNull()
})
