// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'
import { ShellTimeZoneProvider } from '@platform/ui/shell/ShellTimeZoneContext'

import type { ExchangeSlotView, StreamStatusView } from '../contracts/connectionState'
import { ConnectionSyncSection, aggregateStreamStatus } from './ExchangeSyncSections'

function stream(
  accountScope: string,
  marketKind: 'spot' | 'derivative',
  status: StreamStatusView['status']
): StreamStatusView {
  return { accountScope, marketKind, status, lastChangedAt: '2026-12-23T12:00:00.000Z', lastErrorCode: null }
}

function slotOf(overrides: Partial<ExchangeSlotView> = {}): ExchangeSlotView {
  return {
    exchangeId: 'binance', displayName: { 'zh-CN': '币安', 'en-US': 'Binance' },
    connectionId: 'binance-primary', status: 'ready', enabled: true, hasCredentials: true,
    credentialFields: [], permissions: [], failureCode: null, writeFlags: [], syncPolicy: null,
    effectivePolicy: 'realtime', tradeSyncEnabled: true, lastTestAt: null, lastSuccessAt: null,
    lastError: null, lastSnapshotAt: null, lastResyncAt: null, lastTradeSyncAt: null, tradeSyncComplete: null, streams: [], ...overrides
  }
}

function markup(slot: ExchangeSlotView, isStream = true, language: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  return renderToStaticMarkup(
    <ShellLanguageProvider language={language}>
      <ShellTimeZoneProvider timeZone="UTC">
        <ConnectionSyncSection
          busy={null}
          isStream={isStream}
          onPolicyChange={() => undefined}
          onRefresh={() => undefined}
          onResync={() => undefined}
          onTradeSyncChange={() => undefined}
          slot={slot} />
      </ShellTimeZoneProvider>
    </ShellLanguageProvider>
  )
}

describe('设置面实时流状态（B1-8 子项）', () => {
  it('聚合按最差状态：blocked > reconnecting > connecting(隐藏) > live；disabled 忽略', () => {
    expect(aggregateStreamStatus([stream('spot', 'spot', 'blocked'), stream('derivative', 'derivative', 'live')]))
      .toBe('blocked')
    expect(aggregateStreamStatus([stream('spot', 'spot', 'reconnecting'), stream('derivative', 'derivative', 'live')]))
      .toBe('reconnecting')
    expect(aggregateStreamStatus([stream('spot', 'spot', 'connecting'), stream('derivative', 'derivative', 'live')]))
      .toBeNull()
    expect(aggregateStreamStatus([stream('spot', 'spot', 'disabled'), stream('derivative', 'derivative', 'live')]))
      .toBe('live')
    expect(aggregateStreamStatus([stream('spot', 'spot', 'disabled')])).toBeNull()
  })

  it('live 显示标签 +「已连接/Connected」，reconnecting / blocked 给药丸与状态句', () => {
    const live = markup(slotOf({ streams: [stream('spot', 'spot', 'live'), stream('derivative', 'derivative', 'live')] }))
    expect(live).toContain('实时成交流')
    expect(live).toContain('已连接')
    expect(live).not.toContain('实时流已断开')
    const liveEn = markup(slotOf({ streams: [stream('spot', 'spot', 'live')] }), true, 'en-US')
    expect(liveEn).toContain('Live fills')
    expect(liveEn).toContain('Connected')

    const reconnecting = markup(slotOf({ streams: [stream('spot', 'spot', 'reconnecting')] }))
    expect(reconnecting).toContain('正在重连')
    expect(reconnecting).toContain('实时流已断开，正在重连。')
    const blocked = markup(slotOf({ streams: [stream('spot', 'spot', 'blocked')] }))
    expect(blocked).toContain('定时快照')
    expect(blocked).toContain('实时流已断开，正在使用定时快照。')
  })

  it('connecting / disabled / 无 stream 项 不显示该行；交易同步关闭不显示；OKX 保留轮询行且不读流状态', () => {
    for (const slot of [
      slotOf({ streams: [stream('spot', 'spot', 'connecting')] }),
      slotOf({ streams: [stream('spot', 'spot', 'disabled')] }),
      slotOf({ streams: [] }),
      slotOf({ streams: [stream('spot', 'spot', 'live')], tradeSyncEnabled: false }),
      slotOf({ streams: [stream('spot', 'spot', 'live')], enabled: false })
    ]) {
      const html = markup(slot)
      expect(html).not.toContain('实时成交流')
      expect(html).not.toContain('已连接')
      expect(html).not.toContain('正在重连')
      expect(html).not.toContain('定时快照')
    }
    const okx = markup(slotOf({
      exchangeId: 'okx', displayName: { 'zh-CN': 'OKX（欧易）', 'en-US': 'OKX' },
      streams: [stream('spot', 'spot', 'live')]
    }), false)
    expect(okx).toContain('成交更新')
    expect(okx).toContain('轮询')
    expect(okx).not.toContain('实时成交流')
    expect(okx).not.toContain('已连接')
  })
})
