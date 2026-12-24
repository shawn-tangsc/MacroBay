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
import { EVENT_TRADE_WORK_SWEEP_JOB_ID } from '../contracts/eventTradePhases'
import {
  platformTriggerRuntime,
  publishCompletedEventTradeConclusions,
  runEventTradeWorkSweep
} from '../application/eventTradeTriggers'
import { publishCompletedEventTradePlans } from '../application/eventTradePlans'
import { configureEventTradeStore } from '../application/readModels'
import { configureEventTradeNotifications } from '../notifications/eventTradeNotifier'
import { registerEventTradeIpc } from '../ipc/registerEventTradeIpc'
import { createEventTradeSqliteStore, eventTradeStorePolicy, type EventTradeStore } from '../store/eventTradeStore'

export type EventTradePlatformRuntimePorts = Pick<CapabilityRuntimePorts, 'readPorts' | 'dataDir' | 'eventBusRuntime' | 'jobRuntime'>
  & Partial<Pick<CapabilityRuntimePorts, 'ipc' | 'productId' | 'now' | 'log' | 'notifications'>>

let store: EventTradeStore | undefined
const HANDOFF_CONSUMER_ID = 'event-trade.monkey-handoff'
let workSweepRegistered = false

export function configureEventTradeRuntime(ports: EventTradePlatformRuntimePorts | undefined): Readonly<{ dispose: () => void }> | undefined {
  if (ports === undefined) {
    configureInstrumentPriceReads(undefined)
    configureEventWatchReleaseRead(undefined)
    configureMonkeyHandoffReadPort(undefined)
    configureMonkeyHandoffStore(undefined)
    configureEventTradeStore(undefined)
    configureEventTradeNotifications(undefined)
    store?.close()
    store = undefined
    return
  }
  configureEventTradeNotifications({
    ...(typeof ports.notifications?.submit === 'function' ? { submit: ports.notifications.submit } : {}),
    ...(ports.log === undefined ? {} : { log: ports.log })
  })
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
  // 触发相位扫描 + 结论发布：走 @platform/jobs（60s interval），不调模型；入队走平台分析运行时。
  const nowOf = (): string => (ports.now ?? (() => new Date().toISOString()))()
  if (!workSweepRegistered && typeof ports.jobRuntime?.registerHandler === 'function') {
    workSweepRegistered = true
    ports.jobRuntime.registerHandler(EVENT_TRADE_WORK_SWEEP_JOB_ID, async () => {
      const now = nowOf()
      const swept = await runEventTradeWorkSweep({ now })
      if (swept.state === 'completed' && swept.queued > 0) {
        ports.log?.('info', 'EVENT_TRADE_WORK_SWEEP', { queued: swept.queued, requests: swept.requests.map((request) => `${request.eventKey}:${request.phase}`) })
      }
      const published = await publishCompletedEventTradeConclusions({ now })
      if (published.state === 'completed' && published.published > 0) {
        ports.log?.('info', 'EVENT_TRADE_CONCLUSIONS_PUBLISHED', { published: published.published, skipped: published.skipped })
      }
      const runtime = platformTriggerRuntime()
      if (runtime !== undefined) {
        const plans = await publishCompletedEventTradePlans({ now, runtime })
        if (plans.state === 'completed' && plans.published > 0) {
          ports.log?.('info', 'EVENT_TRADE_PLANS_PUBLISHED', { published: plans.published, skipped: plans.skipped })
        }
      }
    })
  }
  if (typeof ports.jobRuntime?.setSchedule === 'function') ports.jobRuntime.setSchedule({
    id: EVENT_TRADE_WORK_SWEEP_JOB_ID,
    owner: 'capability',
    capabilityId: 'event-trade',
    handlerId: EVENT_TRADE_WORK_SWEEP_JOB_ID,
    title: 'Event trade work sweep',
    audience: 'internal',
    trigger: { kind: 'interval', intervalMs: 60_000, anchor: 'lastStart' },
    payload: {}
  })
  // 申猴写交接后发平台事件；收到后调公开读口取完整记录并更新事件工作（幂等）。
  if (typeof ports.eventBusRuntime?.registerConsumer !== 'function') {
    return { dispose: () => undefined }
  }
  if (typeof ports.eventBusRuntime.unregisterConsumer === 'function') ports.eventBusRuntime.unregisterConsumer(HANDOFF_CONSUMER_ID)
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
    // 收到确认事件后立刻跑一拍相位扫描（触发结论入队），不等 60s。
    await runEventTradeWorkSweep({ now: nowOf() })
  })
  return { dispose: () => { if (typeof ports.eventBusRuntime.unregisterConsumer === 'function') ports.eventBusRuntime.unregisterConsumer(HANDOFF_CONSUMER_ID) } }
}
