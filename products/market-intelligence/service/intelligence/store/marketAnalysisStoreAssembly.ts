import type { MarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { createAnalysisIoStore } from '@platform/ai/analysis-run/store/ioStore'
import { migrateAnalysisSchema } from '@platform/ai/analysis-run/store/migration'
import { createAnalysisRetryStore } from '@platform/ai/analysis-run/store/retry'
import type { AnalysisKind, AnalysisRun, AnalysisSummary } from '@capabilities/briefing/browser'
import type { AnalysisRecordReader } from '@platform/ai/analysis-run/store/recordReader'
import { createAnalysisRecordReader } from '@platform/ai/analysis-run/store/recordReader'
import { fromRun } from '@platform/ai/analysis-run/store/records'
import { marketAnalysisTimelineLimits } from '../../../contracts/marketAnalysisTimelineLimits'
import { createWorkLogStore } from './workLogStore'

/**
 * 装配：把一份已经打开的库迁到当前版本，再按同一个顺序把仓库主体要用的四个存储建好。
 *
 * 为什么单独成文件：`marketAnalysisRepository.ts` 贴着 500 行门禁，而「东西怎么接起来」与
 * 「查询怎么写」是两件可以分开读的事——混在一起时，装配那十来行淹没在四百行 SQL 里，谁也不敢动。
 * 仓库主体从此只接成品，不再自己构造依赖。
 *
 * **顺序是装配的一部分**：迁移必须早于任何存储构造。商店的构造函数要读列，库还停在旧版时
 * 会当场炸，而那个错误看起来像「新安装也坏」。schema 版本由调用方传入，版本号仍只有一处
 * （`marketAnalysisStoragePolicy.schemaVersion`），这里不复制一个数字。
 *
 * 这个文件不 import 仓库主体：主体是它的调用方，反过来引会成环。
 */
export type MarketAnalysisRepositoryStores = Readonly<{
  analysisIo: ReturnType<typeof createAnalysisIoStore>
  retry: ReturnType<typeof createAnalysisRetryStore>
  records: AnalysisRecordReader<AnalysisRun, AnalysisSummary, AnalysisKind>
  workLog: ReturnType<typeof createWorkLogStore>
}>

export function assembleMarketAnalysisStores(
  sqlite: MarketAnalysisSqlite,
  schemaVersion: number,
  onWorkLogAppended?: (payload: { maxSeq: number }) => void,
  /**
   * 读者时区（Chief 2026-12-15 拍口子）：殿行「迟到补跑」由读口按它现算，与时间轴同判据。
   * 不注入＝算不出开盘时刻，那一格缺席——不拿一个默认时区猜。
   */
  readerTimeZoneOf?: () => string
): MarketAnalysisRepositoryStores {
  migrateAnalysisSchema(sqlite.database, schemaVersion)
  // One row per model call, in the analysis database but with its own table and its own cleanup:
  // a conclusion and the prompt that produced it age on different clocks, and a failed pass on one
  // must not be recorded as a failure of the other.
  const analysisIo = createAnalysisIoStore(sqlite.database)
  // The one transport retry a run may take, counted from the run rows themselves: the columns are
  // the record, so a crash between claim and call still spends the day's chance.
  const retry = createAnalysisRetryStore(sqlite.database)
  // R39：全仓唯一的类别过滤入口。读侧在这里按 `analysis_kind` 分线，其它地方不许再写类别谓词。
  const records = createAnalysisRecordReader<AnalysisRun, AnalysisKind, AnalysisSummary>(sqlite.database, {
    pageItems: marketAnalysisTimelineLimits.pageItems,
    fromRun: (row) => fromRun<AnalysisKind, Exclude<AnalysisRun['moduleId'], null | undefined>>(row) as AnalysisRun
  })
  // 十二生肖殿：新表由它自己建（与未羊明细表同一类），这里只把唯一写者接起来。
  // S1 只建表与写口；W1–W6 的接线在 S2，读口与实时在 S3。
  const workLog = createWorkLogStore(sqlite.database, {
    ...(onWorkLogAppended === undefined ? {} : { emitAppended: onWorkLogAppended }),
    ...(readerTimeZoneOf === undefined ? {} : { readerTimeZoneOf })
  })
  return { analysisIo, retry, records, workLog }
}
