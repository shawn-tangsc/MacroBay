/**
 * 事件交易 · 进程内公开读口（manifest `readPorts` 指向这里，供其他能力经 `ports.readPorts.get('event-trade')` 取用）。
 *
 * 同源价统一入口（§2.7）、品种配置解析、条件判定（§2.6），以及判断记录读模型（§9.4 / §9.5）。
 * 酉鸡（market-open）与辰龙（macro-research）改为依赖本能力包，不再各装一份分发。
 */
import { eligibleInstruments, priceBasisFor } from '../application/assetConfig'
import { queryDxyHistory } from '../application/dxyHistory'
import { queryMacroReleases } from '../application/macroReleases'
import { queryMonkeyHandoffQueues, receiveMonkeyHandoffs } from '../application/monkeyHandoffReceiver'
import { publishEventTradeRevisions } from '../application/publishEventTrade'
import { queryEventTradeExecutionBlocks } from '../application/executionBlocks'
import { publishCompletedEventTradePlans, queryEventTradePlan } from '../application/eventTradePlans'
import { readInstrumentPriceAt, readLiveInstrumentPrice } from '../application/instrumentPriceReader'
import {
  queryCurrentEventTrades,
  queryEventTradeDetail,
  queryEventTradeRecords,
  queryHomeEventTradeConclusionCard
} from '../application/readModels'
import { evaluateTradeCondition } from '../contracts/tradeCondition'

export const eventTradeReadPorts = Object.freeze({
  readInstrumentPriceAt,
  readLiveInstrumentPrice,
  priceBasisFor,
  eligibleInstruments,
  evaluateTradeCondition,
  queryCurrentEventTrades,
  queryEventTradeRecords,
  queryEventTradeDetail,
  queryHomeEventTradeConclusionCard,
  queryDxyHistory,
  queryMacroReleases,
  queryMonkeyHandoffQueues,
  receiveMonkeyHandoffs,
  publishEventTradeRevisions,
  queryEventTradeExecutionBlocks,
  queryEventTradePlan,
  publishCompletedEventTradePlans
})
