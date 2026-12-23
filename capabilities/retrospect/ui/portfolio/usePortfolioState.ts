/**
 * 驾驶舱入口的数据读取（B2-A）：只读 `getState`，没有连接时给首次空态、已配置未同步给未同步态。
 * 只在内容挂载（打开抽屉/隐藏页）时取一次；不在启动、定时任务或后台轮询里探测。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { openSettingsHub, settingsHubModuleEntryId } from '@capabilities/settings-hub/ui'

import type { ExchangeSlotView, RetrospectStateView } from '../../contracts/connectionState'
import type { PortfolioSnapshotView } from '../../contracts/portfolioSnapshot'
import { useRetrospectText } from '../../i18n'
import { retrospectConnectionClient } from '../read/connectionClient'

export type PortfolioPhase = 'loading' | 'ready' | 'error'

export function usePortfolioState(): Readonly<{
  phase: PortfolioPhase
  state: RetrospectStateView | null
  snapshot: PortfolioSnapshotView | null
  reload: () => void
}> {
  const [phase, setPhase] = useState<PortfolioPhase>('loading')
  const [state, setState] = useState<RetrospectStateView | null>(null)
  const [snapshot, setSnapshot] = useState<PortfolioSnapshotView | null>(null)
  const requestRef = useRef(0)

  const load = useCallback(async (): Promise<void> => {
    const requestId = requestRef.current + 1
    requestRef.current = requestId
    setPhase('loading')
    try {
      const [next, nextSnapshot] = await Promise.all([
        retrospectConnectionClient.getState(),
        retrospectConnectionClient.getPortfolioSnapshot()
      ])
      if (requestRef.current !== requestId) return
      setState(next)
      setSnapshot(nextSnapshot)
      setPhase('ready')
    } catch {
      if (requestRef.current === requestId) setPhase('error')
    }
  }, [])

  useEffect(() => {
    void load()
    return () => { requestRef.current += 1 }
  }, [load])

  return { phase, state, snapshot, reload: () => { void load() } }
}

/** 设置面入口的目标：优先第一条已配置连接，其次第一个未配置交易所。 */
export function portfolioSettingsFocusTarget(
  slots: readonly ExchangeSlotView[]
): string | undefined {
  const configured = slots.find((slot) => slot.hasCredentials && slot.connectionId !== null)
  if (configured !== undefined) return configured.connectionId ?? undefined
  return slots.find((slot) => !slot.hasCredentials)?.exchangeId
}

/** 齿轮与无连接空态都走 N2 公开 helper 去配置面；不把产品路由写进能力。 */
export function openPortfolioSettings(slots: readonly ExchangeSlotView[]): void {
  const focusTarget = portfolioSettingsFocusTarget(slots)
  openSettingsHub({
    entry: settingsHubModuleEntryId('retrospect'),
    settingId: 'exchange-connections',
    ...(focusTarget === undefined ? {} : { focusTarget })
  })
}

/** 打开设置面并传入不透明 focusTarget（N2-4：连接 id / exchangeId / connectionId:trade-sync 由设置面解释）。 */
export function openPortfolioSettingsAt(
  slots: readonly ExchangeSlotView[],
  focusTarget: string
): void {
  openSettingsHub({
    entry: settingsHubModuleEntryId('retrospect'),
    settingId: 'exchange-connections',
    focusTarget
  })
}

/** 交易页签「去开启」：按 N2-3 打开设置面并聚焦该连接的交易同步开关。 */
export function openTradeSyncSettings(slots: readonly ExchangeSlotView[]): void {
  const slot = slots.find((item) => item.connectionId !== null && item.enabled && item.hasCredentials
    && !item.tradeSyncEnabled)
    ?? slots.find((item) => item.connectionId !== null && item.hasCredentials)
    ?? slots.find((item) => item.connectionId !== null)
  if (slot?.connectionId === undefined || slot?.connectionId === null) {
    openPortfolioSettings(slots)
    return
  }
  openSettingsHub({
    entry: settingsHubModuleEntryId('retrospect'),
    settingId: 'exchange-connections',
    focusTarget: `${slot.connectionId}:trade-sync`
  })
}

export function usePortfolioMeta(slots: readonly ExchangeSlotView[]): string {
  const { localize, t } = useRetrospectText()
  const configured = slots.filter((slot) => slot.hasCredentials)
  if (configured.length === 0) return t('retrospect.portfolio.metaDisconnected')
  return t('retrospect.portfolio.metaConnected', {
    exchange: configured.map((slot) => localize(slot.displayName)).join(t('retrospect.portfolio.exchangeJoiner'))
  })
}
