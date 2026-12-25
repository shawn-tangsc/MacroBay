/**
 * 产品装配：源自有作业的排期机制已迁入 `@capabilities/data-sources`
 * （`sourceOwnedJobSchedules`）。这里只绑定产品自己的作业定义表——哪条作业归哪个源由
 * market-watch 的作业定义给出，别处不重写。
 */
import type { JobRuntime } from '@platform/jobs'
import {
  createSourceOwnedJobDefinitions,
  sourceOwnedJobSourceId as sourceOwnedJobSourceIdIn,
  syncSourceOwnedJobSchedules as syncSourceOwnedJobSchedulesIn,
  type SourceOwnedJobDefinition
} from '@capabilities/data-sources'

import { crossAssetIndexJobDefinitions } from '../cross-asset/crossAssetIndexJob'
import { macroMarketJobDefinitions } from '../macro-market/macroMarketJob'
import { realMarketApiDxyJobDefinitions } from '../macro-market/realMarketApiDxyJob'
import { binanceXauJobDefinitions } from '../macro-market/binanceXauJob'
import {
  marketCandlesRetentionJobDefinitions,
  marketKlineRetentionJobDefinitions
} from '../market-candles/marketCandlesRetentionJob'
import { marketKlineJobDefinitions } from '../kline/klineJobs'

export type { SourceOwnedJobDefinition }

/**
 * 产品自有作业（不是通用适配器采集）按源归属的排期定义。
 *
 * 一条作业可以被**停掉**（例如纳指真实指数 `USTEC` 不在套餐里，采集已停）：停掉时这里返回空数组，
 * 排期表里也就没有那一项——不是「排了但空跑」。
 */
export const sourceOwnedJobDefinitions = createSourceOwnedJobDefinitions({
  'twelve-data-market': {
    interval: macroMarketJobDefinitions(),
    optional: [marketCandlesRetentionJobDefinitions()]
  },
  'realmarketapi-market': {
    interval: realMarketApiDxyJobDefinitions(),
    // 纳指真实指数已停采（套餐不含 USTEC）：这里为空，排期表里也就没有它。
    optional: [crossAssetIndexJobDefinitions()]
  },
  'binance-xau-futures': { interval: binanceXauJobDefinitions('futures') },
  'binance-xau-spot': { interval: binanceXauJobDefinitions('spot') },
  'binance-futures-klines': {
    interval: marketKlineJobDefinitions(),
    optional: [marketKlineRetentionJobDefinitions()]
  }
})

/** 反向查：这条排期定义属于哪个源。守卫用例用它把 `listSchedules()` 翻译回源。 */
export function sourceOwnedJobSourceId(definitionId: string): string | undefined {
  return sourceOwnedJobSourceIdIn(sourceOwnedJobDefinitions, definitionId)
}

/**
 * 打开 = 按原定义排期；关掉 = 移除定义。
 *
 * 只做 `setSchedule` / `removeSchedule` 两件事：**不**在这里发一次采集（启动立即跑那条仍由
 * 各 runtime 装配时决定），也不判 `readiness`——调用方（`applyRuntimeEligibility`）已经用
 * 同一份有效启用判过了。
 */
export function syncSourceOwnedJobSchedules(input: {
  jobRuntime: JobRuntime
  sourceId: string
  enabled: boolean
}): void {
  syncSourceOwnedJobSchedulesIn({ ...input, definitions: sourceOwnedJobDefinitions })
}
