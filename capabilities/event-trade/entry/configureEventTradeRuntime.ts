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
import {
  configureMonkeyHandoffReadPort,
  configureMonkeyHandoffStore
} from '../application/monkeyHandoffReceiver'
import { MONKEY_HANDOFF_EVENT_TOPIC, type MonkeyHandoffReadPort } from '../contracts/monkeyHandoff'
import { receiveMonkeyHandoffs } from '../application/monkeyHandoffReceiver'
import { configureEventTradeStore } from '../application/readModels'
import { registerEventTradeIpc } from '../ipc/registerEventTradeIpc'
import { createEventTradeSqliteStore, eventTradeStorePolicy, type EventTradeStore } from '../store/eventTradeStore'

export type EventTradePlatformRuntimePorts = Pick<CapabilityRuntimePorts, 'readPorts' | 'dataDir' | 'eventBusRuntime'>
  & Partial<Pick<CapabilityRuntimePorts, 'ipc' | 'productId' | 'now' | 'log'>>

let store: EventTradeStore | undefined
const HANDOFF_CONSUMER_ID = 'event-trade.monkey-handoff'

export function configureEventTradeRuntime(ports: EventTradePlatformRuntimePorts | undefined): Readonly<{ dispose: () => void }> | undefined {
  if (ports === undefined) {
    configureInstrumentPriceReads(undefined)
    configureEventWatchReleaseRead(undefined)
    configureMonkeyHandoffReadPort(undefined)
    configureMonkeyHandoffStore(undefined)
    configureEventTradeStore(undefined)
    store?.close()
    store = undefined
    return
  }
  const marketWatch = ports.readPorts.get<MarketWatchPriceReadPort>('market-watch')
  const derivatives = ports.readPorts.get<DerivativesMarkPriceReadPort>('derivatives')
  configureEventWatchReleaseRead(ports.readPorts.get<EventWatchReleaseReadPort>('event-watch'))
  // 申猴交接：只经 intelligence 公开读口（queryMonkeyHandoffEvents / queryMonkeyHandoffLeads），不读内部表。
  configureMonkeyHandoffReadPort(ports.readPorts.get<MonkeyHandoffReadPort>('intelligence'))
  configureInstrumentPriceReads({
    ...(marketWatch === undefined ? {} : { marketWatch }),
    ...(derivatives === undefined ? {} : { derivatives })
  })
  store?.close()
  try {
    store = createEventTradeSqliteStore(join(ports.dataDir, eventTradeStorePolicy.fileName))
    configureEventTradeStore(store)
    configureMonkeyHandoffStore(store)
  } catch {
    store = undefined
    configureEventTradeStore(undefined)
    configureMonkeyHandoffStore(undefined)
  }
  if (ports.ipc !== undefined && ports.productId !== undefined) {
    registerEventTradeIpc(ports.productId, ports.ipc.register)
  }
  // 申猴写交接后发平台事件；收到后调公开读口取完整记录并更新事件工作（幂等）。
  ports.eventBusRuntime.unregisterConsumer(HANDOFF_CONSUMER_ID)
  ports.eventBusRuntime.registerConsumer({
    consumerId: HANDOFF_CONSUMER_ID,
    owner: 'product',
    productId: ports.productId,
    topics: [MONKEY_HANDOFF_EVENT_TOPIC]
  }, async () => {
    const view = await receiveMonkeyHandoffs({ now: (ports.now ?? (() => new Date().toISOString()))() })
    if (view.state === 'available' && view.triggerRequests.length > 0) {
      ports.log?.('info', 'EVENT_TRADE_HANDOFF_TRIGGER_REQUESTED', {
        triggerRequests: view.triggerRequests.map((request) => ({
          eventKey: request.eventKey,
          handoffId: request.handoffId,
          instruments: request.instruments
        }))
      })
    }
  })
  return { dispose: () => ports.eventBusRuntime.unregisterConsumer(HANDOFF_CONSUMER_ID) }
}
