/**
 * 平台装配给分析运行器注入的能力读口绑定（§4.1.20.4）。
 *
 * `platform/ai/analysis-run` 自身不得 import 能力层或产品层；需要能力读口的地方由装配层
 * 从这里消费生成的 `capabilityReadPorts`，把读口绑成 AR 需要的端口再交给产品调用方。
 */
import { capabilityReadPorts } from '@capabilities/generated/capabilityReadPorts'
import {
  createAnalysisChangeResolver as createPlatformAnalysisChangeResolver,
  type ChangeItemReader,
  type ChangePipeline,
  type ChangeResolution,
  type ChangeSeverityDecision,
  type ChangeSeverityInput,
  type ChangeSeverityPort,
  type ChangeResolverDeps
} from '@platform/ai/analysis-run/run/analysisRuntimeChangeResolver'
import type { AnalysisChange } from '@platform/ai/analysis-run/run/eventGroupService'

/** 情报能力的严重度读口（纯判定函数，运行时由能力包注入）。 */
type NewsSeverityReads = Readonly<{
  isNewsSeveritySource: (sourceId: string) => boolean
  decideItemTriggerSeverity: (item: ChangeSeverityInput, verdict?: unknown) => ChangeSeverityDecision
}>

function newsSeverityReads(): NewsSeverityReads {
  const entry = capabilityReadPorts.find((candidate) => candidate.capabilityId === 'intelligence')
  if (entry === undefined) throw new Error('analysis-change-resolver-intelligence-read-port-missing')
  return entry.readPorts as unknown as NewsSeverityReads
}

/**
 * 条目的严重度端口：新闻来源判定与严重度决定来自情报读口；「最后一次情绪判定」只走调用方
 * 注入的 reader（读不到就当还没判，与能力包 `readLatestNewsSentiment` 同义）。
 */
function newsSeverityPort<TVerdict>(): ChangeSeverityPort<TVerdict> {
  const reads = newsSeverityReads()
  return {
    isNewsSeveritySource: reads.isNewsSeveritySource,
    decideItemTriggerSeverity: (item, verdict) => reads.decideItemTriggerSeverity(item, verdict),
    readLatestVerdict: (reader, itemId, asOf) => {
      try { return reader?.(itemId, asOf) } catch { return undefined }
    }
  }
}

export type AnalysisChangeResolverWiring<TVerdict, TDomain extends string, TGroupType extends string = string> = Readonly<{
  pipeline: ChangePipeline
  /** 按 itemId 读持久化完整条目的读口；给了就只认它（内存只是缓存）。 */
  readItem?: ChangeItemReader
  /** 读「最后一次情绪判定」的 reader；缺省时按尚未判定处理。 */
  latestNewsSentiment?: (itemId: string, asOf: string) => TVerdict | undefined
  now: () => string
  log?: ChangeResolverDeps<TVerdict, TDomain, TGroupType>['log']
  /** 域判定规则由能力包/装配注入（平台不内置领域词表）。 */
  resolveItemDomain: ChangeResolverDeps<TVerdict, TDomain, TGroupType>['resolveItemDomain']
  /** 按条解读时新闻条目的域。 */
  newsItemDomain: TDomain
  /** 域 → 事件组类型；缺省按同名域直通。 */
  groupTypeOf?: (domain: TDomain) => TGroupType
}>

/**
 * 分析运行的变化解析器：机制在平台 `analysis-run`，严重度端口从生成的 `capabilityReadPorts`
 * 取情报读口；领域词表与新闻域由调用方注入。行为与产品旧壳逐项一致。
 */
export function createAnalysisChangeResolverForProduct<TVerdict, TDomain extends string, TGroupType extends string = string>(
  deps: AnalysisChangeResolverWiring<TVerdict, TDomain, TGroupType>
): (payload: unknown, intent?: 'market' | 'news') => Promise<ChangeResolution<AnalysisChange<TDomain, TGroupType>>> {
  return createPlatformAnalysisChangeResolver<TVerdict, TDomain, TGroupType>({
    pipeline: deps.pipeline,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem }),
    ...(deps.latestNewsSentiment === undefined ? {} : { latestVerdict: deps.latestNewsSentiment }),
    now: deps.now,
    ...(deps.log === undefined ? {} : { log: deps.log }),
    resolveItemDomain: deps.resolveItemDomain,
    newsItemDomain: deps.newsItemDomain,
    groupTypeOf: deps.groupTypeOf ?? (domain => domain as unknown as TGroupType),
    severity: newsSeverityPort<TVerdict>()
  })
}
