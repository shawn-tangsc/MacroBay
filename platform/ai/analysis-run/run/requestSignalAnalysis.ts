import {
  createSignalAnalysisRequest,
  type SignalAnalysisEntryLike,
  type SignalAnalysisRequestDeps,
  type SignalAnalysisService
} from './signalAnalysisRequest'

/** 一批信号的证据超过上限时的具名原因（切批之后不该再出现）。 */
export const signalBatchOversizedReasonCode = 'signal-batch-oversized' as const

export type SignalGroupMergeKeyRules = Readonly<{
  mergeKeyPrefix: string
  /** 模块特定锚：返回 `undefined` 时按 UTC 日。领域模块规则由装配注入。 */
  anchorOf?: (moduleId: string, input: Readonly<{ storyKey?: string; releaseKey?: string }>) => string | undefined
}>

/**
 * 信号组键：`<前缀>|<模块 id>|<锚>`。默认锚是 UTC 日；模块专用锚（某一条新闻、某一场发布）
 * 通过 `anchorOf` 注入。组键的具体领域规则不在这里写死。
 */
export function signalGroupMergeKey(
  moduleId: string,
  observedAt: string,
  rules: SignalGroupMergeKeyRules,
  input: Readonly<{ storyKey?: string; releaseKey?: string }> = {}
): string {
  const anchor = rules.anchorOf?.(moduleId, input)
  return [
    rules.mergeKeyPrefix,
    moduleId,
    anchor !== undefined && anchor.trim() !== '' ? anchor : observedAt.slice(0, 10)
  ].join('|')
}

/**
 * 信号分析入口（通用形状）：把一批信号交给分析运行入队。
 * 领域策略、仓储/冻结作业端口与触发键/证据/退避绑定全部由调用方注入；
 * 入队状态机与账本写入在 `./signalAnalysisRequest`。
 */
export function createSignalAnalysisEntry<
  TEntry extends SignalAnalysisEntryLike = SignalAnalysisEntryLike,
  TGroupType extends string = string
>(deps: SignalAnalysisRequestDeps<TEntry, TGroupType>): SignalAnalysisService<TEntry, TGroupType> {
  return createSignalAnalysisRequest<TEntry, TGroupType>(deps)
}
