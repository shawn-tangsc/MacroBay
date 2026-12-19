// @vitest-environment happy-dom
import { ProductFundsLedgerUiProvider } from './ProductFundsLedgerUiProvider'
import { act, createElement, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { ModuleSignalAnalysisRead } from '../../../../service/intelligence/analysis/signalAnalysisRead'
import { productText } from '../../../shared/i18n/productText'
import { fundsLedgerText } from '@capabilities/funds-ledger/browser'
import { CapitalConditionsPanel } from '@capabilities/funds-ledger/ui'
import { capitalConditionsReadRetryDelaysMs, useCapitalConditions } from '@capabilities/funds-ledger/ui'

/**
 * 用户 2026-12-14：「本地读是毫秒级，慢的是读口排队」——所以这张卡在排队时**不许整卡空白**，
 * 也不许把「在等」画成「读失败」。这组用例钉两件事：
 * 1. 首帧就有卡框与两张表，哪一块还没回来只在这一块里说「正在读取…」；
 * 2. 快照（本地行）先落屏，信号那一路晚到/失败都不许把行撤走；失败才落「暂时读不到 + 再试一次」。
 */
const asOf = '2026-08-18T08:00:00.000Z'
const text = fundsLedgerText['zh-CN'].pages.intelligence.portal.dashboard.capitalConditions
const dataText = { ...productText['zh-CN'].pages.intelligence.portal.data, ...fundsLedgerText['zh-CN'].pages.intelligence.portal.data }

type Deferred<T> = Readonly<{ promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void }>

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

function snapshot(): unknown {
  return {
    state: 'available' as const,
    asOf,
    // 只有 ETF 那一路读不到：稳定币这一路的本地行应该立刻能画。
    etf: { state: 'unavailable' as const },
    coreStablecoins: {
      observedAt: '2026-08-17T07:00:00.000Z',
      verifiedAt: '2026-08-17T07:30:00.000Z',
      currentUsd: 254_900_000_000,
      todayTotalUsd: 282_905_137_397,
      change1dUsd: 0,
      change1dPercent: 0,
      change7dUsd: 0,
      change7dPercent: 0,
      change30dUsd: 1,
      change30dPercent: 0.01
    },
    conclusion: 'partial' as const
  }
}

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.replaceChildren()
})

async function mount(
  client: { querySnapshot: (input: { asOf: string }) => Promise<unknown> },
  signalClient: { query: (input: { asOf: string }) => Promise<ModuleSignalAnalysisRead> }
): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  const localRoot = createRoot(container)
  root = localRoot
  const now = (): Date => new Date(asOf)
  const Card = (): React.ReactElement => createElement(CapitalConditionsPanel, {
    text,
    state: useCapitalConditions({ client: client as never, signalClient, now }),
    onRefresh: () => undefined
  })
  await act(async () => localRoot.render(createElement(ShellLanguageProvider, {
    language: 'zh-CN',
    children: createElement(ProductFundsLedgerUiProvider, { children: createElement(ShellTimeZoneProvider, {
      timeZone: 'UTC',
      children: createElement(Card)
    }) })})))
  return container
}

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve() })
}

describe('a capital card whose reads are still in flight', () => {
  it('keeps the structure, paints the local snapshot first, and lets only the missing block wait', async () => {
    vi.useFakeTimers()
    try {
      const snapshotRead = deferred<unknown>()
      const signalRead = deferred<ModuleSignalAnalysisRead>()
      const container = await mount(
        { querySnapshot: () => snapshotRead.promise },
        { query: () => signalRead.promise }
      )
      await flush()

      // 首帧：不是一块空白转圈——两张表的表头、行名都在，各块自己说「正在读取…」。
      expect(container.querySelector('.mi-capital-conditions__stable-table')).not.toBeNull()
      expect(container.querySelector('.mi-capital-conditions__etf-table')).not.toBeNull()
      // 两张表各一行「在等」，资金流那一块用同一句在它自己的块里说。
      expect(container.querySelectorAll('[data-status-row="waiting"]')).toHaveLength(2)
      expect(container.querySelectorAll('[data-etf-flow="waiting"]')).toHaveLength(1)
      expect(container.textContent).toContain(text.waiting)
      // 在等不是失败：没有失败句、没有重试。
      expect(container.textContent).not.toContain(dataText.temporarilyUnavailable)
      expect(container.textContent).not.toContain(dataText.retry)

      // 读口压了 3 秒：还在等，不提前判失败。
      await act(async () => { await vi.advanceTimersByTimeAsync(3000) })
      expect(container.querySelectorAll('[data-status-row="waiting"]')).toHaveLength(2)
      expect(container.querySelectorAll('[data-etf-flow="waiting"]')).toHaveLength(1)
      expect(container.querySelector('[data-status-row="unavailable"]')).toBeNull()

      // 快照回来了、信号还没回来：本地行先画，不等信号那一路。
      await act(async () => snapshotRead.resolve(snapshot()))
      await flush()
      expect(container.querySelector('[data-live-row]')?.textContent).toContain('$282.9B')
      expect(container.querySelectorAll('[data-status-row="waiting"]')).toHaveLength(0)
      expect(container.querySelector('.mi-signal-read-issue')).toBeNull()

      // 信号那一路失败：行照旧在，只有「市场资金流」那块留下失败标记。
      await act(async () => signalRead.reject(new Error('signal down')))
      await flush()
      expect(container.querySelector('[data-live-row]')?.textContent).toContain('$282.9B')
      expect(container.querySelector('.mi-signal-read-issue')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('lands a real failure as a retryable state inside the structure, not as a permanent wait', async () => {
    vi.useFakeTimers()
    try {
      const signalRead = deferred<ModuleSignalAnalysisRead>()
      const container = await mount(
        { querySnapshot: async () => { throw new Error('down') } },
        { query: () => signalRead.promise }
      )
      await flush()

      for (const delay of capitalConditionsReadRetryDelaysMs) {
        await act(async () => { await vi.advanceTimersByTimeAsync(delay) })
      }
      await flush()

      // 失败才落「暂时读不到 + 再试一次」；表还在，等待行退出。
      expect(container.querySelector('[data-status-row="unavailable"]')).not.toBeNull()
      expect(container.textContent).toContain(dataText.temporarilyUnavailable)
      expect(container.textContent).toContain(dataText.retry)
      expect(container.querySelectorAll('[data-status-row="waiting"]')).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  /**
   * 用户 2026-12-14：「如果是还在读，那应该 loading 啊」。
   * 点了「再试一次」到结果回来之间（宿主正在重新采集，`refreshing` 为真），屏上必须是 loading，
   * 不许继续挂着「暂时读不到 / 再试一次」——那会让人以为按钮没生效。
   */
  it('goes back to loading the moment the retry button is clicked', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    const onRefresh = vi.fn()
    const unavailable = { state: 'unavailable' as const, reason: 'query-failed' as const }
    // 宿主的契约：点重试先置 refreshing，再采集、再重读（与 CryptoIntelligenceDashboard 同形）。
    const UnavailableCard = (): ReturnType<typeof createElement> => {
      const [refreshing, setRefreshing] = useState(false)
      return createElement(CapitalConditionsPanel, {
        text,
        state: unavailable,
        onRefresh: () => { onRefresh(); setRefreshing(true) },
        refreshing
      })
    }
    await act(async () => root!.render(createElement(ShellLanguageProvider, {
      language: 'zh-CN',
      children: createElement(ProductFundsLedgerUiProvider, { children: createElement(ShellTimeZoneProvider, { timeZone: 'UTC', children: createElement(UnavailableCard) }) })})))

    // 点击前是错误态：一颗「再试一次」。
    expect(container.querySelector('section[data-state="unavailable"]')).not.toBeNull()
    const retry = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === dataText.retry)
    expect(retry).toBeDefined()
    await act(async () => retry!.dispatchEvent(new MouseEvent('click', { bubbles: true })))

    expect(onRefresh).toHaveBeenCalledTimes(1)
    // 点完立刻 loading：两张表各一行「正在读取…」，不是继续挂着错误态等结果。
    expect(container.querySelector('section[data-state="loading"]')).not.toBeNull()
    expect(container.querySelectorAll('[data-status-row="waiting"]')).toHaveLength(2)
    expect(container.textContent).not.toContain(dataText.temporarilyUnavailable)
    expect(container.textContent).not.toContain(dataText.retry)
  })
})
