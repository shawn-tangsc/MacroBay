// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { WorkLogPage } from '../../../../service/intelligence/store/workLogStore'
import { ZodiacHallContainer } from './ZodiacHallContainer'
import { HALL_TEXT_KEYS } from './ZodiacHall'

/**
 * 容器：读者滚下去以后，新记录**不许把视口顶走**——只浮一条可点的提示；点它才回到最新。
 *
 * jsdom/happy-dom 没有真布局，`scrollTop` 是普通可写属性；这里断的正是「代码有没有去写它」。
 */
let root: Root | undefined
let host: HTMLDivElement | undefined

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

const at = '2026-12-09T05:00:00.000Z'
function item(seq: number) {
  return {
    seq, workKey: `run:${seq}`, revision: 1, actorKey: 'zodiac-rat' as const, moduleId: 'market-state',
    eventKind: 'ai-action' as const, status: 'succeeded' as const, titleKey: 'k', titleParams: {},
    occurredAt: at, recordedAt: at, bodyState: 'ok' as const, detailRef: {}
  }
}
function page(seqs: readonly number[]): WorkLogPage {
  return { items: seqs.map(item), nextAfterSeq: seqs.length === 0 ? 0 : Math.max(...seqs), nextBeforeSeq: null, oldestSeq: 1, hasMore: false, cursorExpired: false }
}

const text = (key: string, params: Record<string, string | number> = {}): string => {
  const raw = key === HALL_TEXT_KEYS.newRecords ? '{count} 条新记录' : key
  return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''))
}

async function flush(): Promise<void> {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}

describe('殿容器：滚动时不动视口', () => {
  it('已在下面时来新记录：scrollTop 不变、浮「N 条新记录」；点它才回顶部', async () => {
    let handler: ((payload: unknown) => void) | undefined
    let calls = 0
    const ports = {
      list: async () => (++calls === 1 ? page([5, 4, 3]) : page([6])),
      subscribe: (next: (payload: unknown) => void) => { handler = next; return () => { handler = undefined } },
      subscribeActivity: () => () => undefined,
      activity: async () => ({ revision: 1, items: [] }),
      statusSummary: async () => []
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(ZodiacHallContainer, {
        ports,
        detailOf: async () => ({ workKey: 'run:6', items: [], bodyState: 'ok' as const }),
        resolveText: text,
        timeOf: () => '09:00'
      }))
    })
    await flush()

    const scroller = host.querySelector('.zodiac-hall__scroll') as HTMLDivElement
    scroller.scrollTop = 120

    await act(async () => { handler?.({ maxSeq: 6 }) })
    await flush()

    expect(scroller.scrollTop).toBe(120)
    const banner = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('条新记录'))
    expect(banner).toBeDefined()

    await act(async () => { banner!.click() })
    expect(scroller.scrollTop).toBe(0)
  })
})
