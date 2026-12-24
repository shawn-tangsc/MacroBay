import type { MacroHistoryAsOfRequest, MacroHistoryAsOfResult } from '../read/macroHistoryAsOf'
import type { BriefingListedNewsReadInput, BriefingListedNewsResult } from '../contracts/dailyBriefingListedNews'
import { installBriefMarketBackfill } from '../service/dailyBriefMarketBackfill'

/**
 * briefing 的进程内公开读口（§4.1.20.2，manifest `readPorts` 指向 `briefingReadPorts`）。
 *
 * 目前含三项：
 * - `queryMacroHistoryAsOf`：日报回补按截止时点读宏观历史（实现 helper
 * `createMacroHistoryAsOfQuery` 在本包 `read/macroHistoryAsOf.ts`）。它依赖的存储读口
 * 归 macro-research（§4.1.19 ① 宏观/政策），由 `configureBriefingRuntime(ports)` 收到的
 * 统一端口 `ports.readPorts.get('macro-research')` 在调用时取；没配或对方没导出该方法时
 * 返回 `undefined`（调用方按「读不到」记缺口，不当作没有数据）。
 * - `queryDailyBriefingListedNewsIds`：当日卯兔简报已列新闻 id（r57 每日摘要去重用）。
 *   读本包自己的 `dailyBriefings`，实现 helper 在 `read/dailyBriefingListedNews.ts`；未接、
 *   抛错、形状不符都返回 `unavailable`，绝不冒充 `none`（确实没有简报）。
 * - `installBriefBackfill`：market-watch 的 cross-asset 装配建好跨资产库与客户端后，经
 *   `ports.readPorts.get('briefing')` 取本方法回填简报素材（实现本体是
 *   `service/dailyBriefMarketBackfill.ts` 的 `installBriefMarketBackfill`；market-watch 不
 *   反向 import briefing 的实现文件，只认这一个读口形状）。
 */
export type BriefingBarBackfillInstaller = typeof installBriefMarketBackfill

export type BriefingReadPorts = Readonly<{
  queryMacroHistoryAsOf: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
  queryDailyBriefingListedNewsIds: (input: BriefingListedNewsReadInput) => Promise<BriefingListedNewsResult>
  installBriefBackfill: BriefingBarBackfillInstaller
}>

type MacroHistoryReader = Readonly<{
  queryMacroHistoryAsOf?: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
}>

export type BriefingReadPortInput = Readonly<{
  /** 其他能力的读口查找（平台统一端口 `readPorts` 的同一形状）。 */
  readPorts?: Readonly<{ get<T = unknown>(capabilityId: string): T | undefined }>
  /** 「当日已列新闻 id」查询本体；未配（读口未接）→ unavailable。 */
  listedNewsQuery?: (input: BriefingListedNewsReadInput) => Promise<BriefingListedNewsResult>
  now?: () => string
}>

function isListedNewsResult(value: unknown): value is BriefingListedNewsResult {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (typeof record.date !== 'string' || typeof record.readAt !== 'string') return false
  if (record.state === 'available') {
    return typeof record.editionCount === 'number'
      && Number.isInteger(record.editionCount)
      && record.editionCount >= 0
      && Array.isArray(record.itemIds)
      && record.itemIds.every((id) => typeof id === 'string')
  }
  if (record.state === 'none') return true
  if (record.state === 'unavailable') return record.reason === undefined || typeof record.reason === 'string'
  return false
}

export function createBriefingReadPorts(input: BriefingReadPortInput = {}): BriefingReadPorts {
  const now = input.now ?? (() => new Date().toISOString())
  const listedNewsUnavailable = (date: unknown, reason: string): BriefingListedNewsResult =>
    Object.freeze({
      state: 'unavailable' as const,
      date: typeof date === 'string' ? date : '',
      reason,
      readAt: now()
    })
  return Object.freeze({
    queryMacroHistoryAsOf: (request: MacroHistoryAsOfRequest): MacroHistoryAsOfResult | undefined => {
      const macro = input.readPorts?.get<MacroHistoryReader>('macro-research')
      return macro?.queryMacroHistoryAsOf?.(request)
    },
    queryDailyBriefingListedNewsIds: async (request: BriefingListedNewsReadInput): Promise<BriefingListedNewsResult> => {
      const query = input.listedNewsQuery
      if (query === undefined) return listedNewsUnavailable(request?.date, 'briefing-listed-news-read-port-unavailable')
      try {
        const result = await query(request)
        if (!isListedNewsResult(result) || result.date !== request?.date) {
          return listedNewsUnavailable(request?.date, 'shape-mismatch')
        }
        return result
      } catch {
        return listedNewsUnavailable(request?.date, 'read-failed')
      }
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
  queryDailyBriefingListedNewsIds: (request: BriefingListedNewsReadInput): Promise<BriefingListedNewsResult> =>
    configuredReadPorts.queryDailyBriefingListedNewsIds(request),
  installBriefBackfill: installBriefMarketBackfill
})
