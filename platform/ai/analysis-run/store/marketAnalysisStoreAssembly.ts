import type { DatabaseSync } from 'node:sqlite'

import type { AgentHallAppendedPayload } from '@platform/agent-hall/runtime/events'
import type { AnalysisKind } from '../contracts/analysisKinds'
import type { AnalysisSummary } from '../contracts/analysisOutput'
import type { AnalysisRun } from '../contracts/analysisRun'
import { createAnalysisIoStore } from './ioStore'
import { migrateAnalysisSchema } from './migration'
import { createAnalysisRecordReader, type AnalysisRecordReader } from './recordReader'
import { fromRun } from './records'
import { createAnalysisRetryStore } from './retry'
import type { MarketAnalysisSqlite } from './sqlite'

/** 工作记录 store 与页大小由产品装配注入；平台只持有接口与装配顺序。 */
export type MarketAnalysisWorkLogStoreOptions = Readonly<{
  emitAppended?: (payload: AgentHallAppendedPayload) => void
  readerTimeZoneOf?: () => string
}>

export type MarketAnalysisRepositoryStores<TWorkLog, TRun extends AnalysisRun, TSummary extends AnalysisSummary> = Readonly<{
  analysisIo: ReturnType<typeof createAnalysisIoStore>
  retry: ReturnType<typeof createAnalysisRetryStore>
  records: AnalysisRecordReader<TRun, TSummary, AnalysisKind>
  workLog: TWorkLog
}>

/**
 * 装配：把一份已经打开的库迁到当前版本，再按同一个顺序把仓库主体要用的四个存储建好。
 *
 * **顺序是装配的一部分**：迁移必须早于任何存储构造。商店的构造函数要读列，库还停在旧版时
 * 会当场炸，而那个错误看起来像「新安装也坏」。schema 版本由调用方传入，版本号仍只有一处。
 *
 * workLog store 工厂与时间轴页大小由装配方注入：workLog 的写点内容与领域文案属产品/能力层，
 * 平台不按名字引用它们；页大小的唯一数字留在产品契约里。
 *
 * 这个文件不 import 仓库主体：主体是它的调用方，反过来引会成环。
 */
export function assembleMarketAnalysisStores<
  TRun extends AnalysisRun,
  TSummary extends AnalysisSummary,
  TWorkLog
>(
  sqlite: MarketAnalysisSqlite,
  schemaVersion: number,
  createWorkLogStore: (database: DatabaseSync, options: MarketAnalysisWorkLogStoreOptions) => TWorkLog,
  pageItems: number,
  onWorkLogAppended?: (payload: AgentHallAppendedPayload) => void,
  readerTimeZoneOf?: () => string
): MarketAnalysisRepositoryStores<TWorkLog, TRun, TSummary> {
  migrateAnalysisSchema(sqlite.database, schemaVersion)
  const analysisIo = createAnalysisIoStore(sqlite.database)
  const retry = createAnalysisRetryStore(sqlite.database)
  const records = createAnalysisRecordReader<TRun, AnalysisKind, TSummary>(sqlite.database, {
    pageItems,
    fromRun: (row) => fromRun<TRun['analysisKind'], Exclude<TRun['moduleId'], null | undefined>>(row) as TRun
  })
  const workLog = createWorkLogStore(sqlite.database, {
    ...(onWorkLogAppended === undefined ? {} : { emitAppended: onWorkLogAppended }),
    ...(readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf })
  })
  return { analysisIo, retry, records, workLog }
}
