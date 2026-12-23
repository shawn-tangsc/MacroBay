/**
 * 事件交易 · 进程内公开读口（manifest `readPorts` 指向这里，供其他能力经 `ports.readPorts.get('event-trade')` 取用）。
 *
 * 同源价统一入口（§2.7）、品种配置解析与条件判定都在这里；
 * 酉鸡（market-open）与辰龙（macro-research）改为依赖本能力包，不再各装一份分发。
 */
import { eligibleInstruments, priceBasisFor } from '../application/assetConfig'
import { readInstrumentPriceAt, readLiveInstrumentPrice } from '../application/instrumentPriceReader'
import { evaluateTradeCondition } from '../contracts/tradeCondition'

export const eventTradeReadPorts = Object.freeze({
  readInstrumentPriceAt,
  readLiveInstrumentPrice,
  priceBasisFor,
  eligibleInstruments,
  evaluateTradeCondition
})
