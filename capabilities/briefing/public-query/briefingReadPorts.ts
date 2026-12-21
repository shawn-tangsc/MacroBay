import type { MacroHistoryAsOfRequest, MacroHistoryAsOfResult } from '../read/macroHistoryAsOf'
import { installBriefMarketBackfill } from '../service/dailyBriefMarketBackfill'

/**
 * briefing 的进程内公开读口（§4.1.20.2，manifest `readPorts` 指向 `briefingReadPorts`）。
 *
 * 目前含两项：
 * - `queryMacroHistoryAsOf`：日报回补按截止时点读宏观历史（实现 helper
 * `createMacroHistoryAsOfQuery` 在本包 `read/macroHistoryAsOf.ts`）。它依赖的存储读口
 * 归 macro-research（§4.1.19 ① 宏观/政策），由 `configureBriefingRuntime(ports)` 收到的
 * 统一端口 `ports.readPorts.get('macro-research')` 在调用时取；没配或对方没导出该方法时
 * 返回 `undefined`（调用方按「读不到」记缺口，不当作没有数据）。
 * - `installBriefBackfill`：market-watch 的 cross-asset 装配建好跨资产库与客户端后，经
 *   `ports.readPorts.get('briefing')` 取本方法回填简报素材（实现本体是
 *   `service/dailyBriefMarketBackfill.ts` 的 `installBriefMarketBackfill`；market-watch 不
 *   反向 import briefing 的实现文件，只认这一个读口形状）。
 */
export type BriefingBarBackfillInstaller = typeof installBriefMarketBackfill

export type BriefingReadPorts = Readonly<{
  queryMacroHistoryAsOf: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
  installBriefBackfill: BriefingBarBackfillInstaller
}>

type MacroHistoryReader = Readonly<{
  queryMacroHistoryAsOf?: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
}>

export type BriefingReadPortInput = Readonly<{
  /** 其他能力的读口查找（平台统一端口 `readPorts` 的同一形状）。 */
  readPorts?: Readonly<{ get<T = unknown>(capabilityId: string): T | undefined }>
}>

export function createBriefingReadPorts(input: BriefingReadPortInput = {}): BriefingReadPorts {
  return Object.freeze({
    queryMacroHistoryAsOf: (request: MacroHistoryAsOfRequest): MacroHistoryAsOfResult | undefined => {
      const macro = input.readPorts?.get<MacroHistoryReader>('macro-research')
      return macro?.queryMacroHistoryAsOf?.(request)
    },
    installBriefBackfill: installBriefMarketBackfill
  })
}

let configuredReadPorts: BriefingReadPorts = createBriefingReadPorts()

/** configureBriefingRuntime 每次收到统一端口时绑定一次；传 `undefined` 只供用例清理。 */
export function configureBriefingReadPorts(input: BriefingReadPortInput | undefined): void {
  configuredReadPorts = createBriefingReadPorts(input ?? {})
}

export const briefingReadPorts: BriefingReadPorts = Object.freeze({
  queryMacroHistoryAsOf: (request: MacroHistoryAsOfRequest): MacroHistoryAsOfResult | undefined =>
    configuredReadPorts.queryMacroHistoryAsOf(request),
  installBriefBackfill: installBriefMarketBackfill
})
