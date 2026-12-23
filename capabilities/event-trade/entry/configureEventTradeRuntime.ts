/**
 * 事件交易 · 平台统一装配入口。
 *
 * 平台把三条同源价腿（market-watch / derivatives）的读口经 `ports.readPorts` 交给本能力；
 * 未接线时统一入口回 `not-wired`，不抛、不返回 undefined。
 */
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'

import {
  configureInstrumentPriceReads,
  type DerivativesMarkPriceReadPort,
  type MarketWatchPriceReadPort
} from '../application/instrumentPriceReader'

export type EventTradePlatformRuntimePorts = Pick<CapabilityRuntimePorts, 'readPorts'>

export function configureEventTradeRuntime(ports: EventTradePlatformRuntimePorts | undefined): void {
  if (ports === undefined) {
    configureInstrumentPriceReads(undefined)
    return
  }
  const marketWatch = ports.readPorts.get<MarketWatchPriceReadPort>('market-watch')
  const derivatives = ports.readPorts.get<DerivativesMarkPriceReadPort>('derivatives')
  configureInstrumentPriceReads({
    ...(marketWatch === undefined ? {} : { marketWatch }),
    ...(derivatives === undefined ? {} : { derivatives })
  })
}
