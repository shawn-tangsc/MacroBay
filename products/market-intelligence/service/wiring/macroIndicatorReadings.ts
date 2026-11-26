import type { DatabaseSync } from 'node:sqlite'

import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { createMacroIndicatorReadService } from '../intelligence/macro-calendar/macroIndicatorReadService'
import { readMacroIndicatorCardGap } from '../intelligence/macro-calendar/macroIndicatorCardGapRead'
import { registerMacroIndicatorIpc } from '../intelligence/macro-calendar/ipc/registerMacroIndicatorIpc'
import {
  createFredObservationsFetcher, readFredIndicatorYoY, type FredObservationsFetcher
} from '../intelligence/macro-calendar/fredIndicatorYoY'
import { readNextReleaseForMetric } from '../intelligence/macro-calendar/marketCalendarStandardMonthRead'
import { readStandardActuals } from '../intelligence/macro-calendar/macroIndicatorStandardActuals'
import { readPolymarketConsensus } from '../intelligence/macro-calendar/polymarketConsensus'
import type { MacroCalendarRepository } from '../intelligence/macro-calendar/macroCalendarRepository'

/**
 * 三张关键指标卡的**只读**接线（从 `bootstrap.ts` 搬出，体积门禁只减不增）。
 *
 * 这里只把「读哪里」接上，不判任何口径：期次闸、取值链、缺值原因都在
 * `macroIndicatorReadService` 与它调的那几个单元里。五个读数口都可选、都显式传——
 * 不传就是这一档不存在，不退回猜测（见 `MacroIndicatorReadDependencies` 的注释）。
 *
 * `fredObservations` 返回给装配处：官方序列与落地同步共用同一个 fetcher（同一个凭据出口）。
 */
export function wireMacroIndicatorReadings(input: Readonly<{
  register: ProductIpcRegistrar
  repository: Pick<MacroCalendarRepository, 'readLatestReleaseForMetric' | 'readBackupExpectationRow'>
  database: DatabaseSync
  /** 模块的出口：FRED 的 key 由它加上，这里不碰凭据本身。 */
  fetchText: (url: string, sourceId: string) => Promise<string>
}>): Readonly<{ fredObservations: FredObservationsFetcher }> {
  const fredObservations = createFredObservationsFetcher(input.fetchText)
  // 排期只问标准表一处（编一个期次会去查一个不存在的盘）；盘口走预测市场那个源的出口，
  // 它是 `authMode: none`，和 FRED 一样不在这里碰凭据。
  registerMacroIndicatorIpc(input.register, createMacroIndicatorReadService(input.repository, {
    readOfficialYoY: (metricKey) => readFredIndicatorYoY(metricKey, fredObservations),
    nextReleaseFor: (metricKey, asOf) => readNextReleaseForMetric(input.database, { metricKey, asOf }),
    readStandardActual: (metricKey, asOf) => readStandardActuals(input.database, { metricKey, asOf }),
    readMarketConsensus: (consensus) => readPolymarketConsensus({
      ...consensus, fetchText: (url) => input.fetchText(url, 'policy-path-market')
    }),
    readCardGap: (metricKey, asOf) => readMacroIndicatorCardGap(input.database, { metricKey, asOf })
  }))
  return Object.freeze({ fredObservations })
}
