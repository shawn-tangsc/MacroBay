/**
 * 事件交易 · 平台统一装配入口。
 *
 * 平台把三条同源价腿（market-watch / derivatives）的读口经 `ports.readPorts` 交给本能力，
 * 按 `ports.dataDir` 存放 `event-trade.sqlite`，并把四个读模型挂到 IPC；
 * 未接线时统一入口回 `not-wired`，不抛、不返回 undefined。
 */
import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import {
  configureInstrumentPriceReads,
  type DerivativesMarkPriceReadPort,
  type MarketWatchPriceReadPort
} from '../application/instrumentPriceReader'
import { configureEventWatchReleaseRead, type EventWatchReleaseReadPort } from '../application/macroReleases'
import { configureEventTradeStore } from '../application/readModels'
import { registerEventTradeIpc } from '../ipc/registerEventTradeIpc'
import { createEventTradeSqliteStore, eventTradeStorePolicy, type EventTradeStore } from '../store/eventTradeStore'

export type EventTradePlatformRuntimePorts = Pick<CapabilityRuntimePorts, 'readPorts' | 'dataDir'>
  & Partial<Pick<CapabilityRuntimePorts, 'ipc' | 'productId'>>

let store: EventTradeStore | undefined

export function configureEventTradeRuntime(ports: EventTradePlatformRuntimePorts | undefined): void {
  if (ports === undefined) {
    configureInstrumentPriceReads(undefined)
    configureEventWatchReleaseRead(undefined)
    configureEventTradeStore(undefined)
    store?.close()
    store = undefined
    return
  }
  const marketWatch = ports.readPorts.get<MarketWatchPriceReadPort>('market-watch')
  const derivatives = ports.readPorts.get<DerivativesMarkPriceReadPort>('derivatives')
  configureEventWatchReleaseRead(ports.readPorts.get<EventWatchReleaseReadPort>('event-watch'))
  configureInstrumentPriceReads({
    ...(marketWatch === undefined ? {} : { marketWatch }),
    ...(derivatives === undefined ? {} : { derivatives })
  })
  store?.close()
  try {
    store = createEventTradeSqliteStore(join(ports.dataDir, eventTradeStorePolicy.fileName))
    configureEventTradeStore(store)
  } catch {
    store = undefined
    configureEventTradeStore(undefined)
  }
  if (ports.ipc !== undefined && ports.productId !== undefined) {
    registerEventTradeIpc(ports.productId, ports.ipc.register)
  }
}
