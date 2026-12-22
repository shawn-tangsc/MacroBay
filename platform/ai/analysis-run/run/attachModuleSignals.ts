import { attachModuleSignalDispatch, type ModuleSignalDispatchHost, type ModuleSignalProducerLike } from './attachModuleSignalDispatch'
import { assembleSignalAnalysisRead, type ModuleSignalAnalysisRead, type SignalWithWindow } from '../store/signalAnalysisRead'
import type { SignalTriggerLedgerState } from './signalAnalysisState'
import type { SignalAnalysisReader as GenericSignalAnalysisReader } from './mountSignalAnalysisReader'

/**
 * 信号读口的两件事，都在装配层挂上：分析状态读取（迟绑定）与 producer 分发。
 *
 * 具体有哪些腿、每条腿的规则与读口由调用方（能力公开入口 / 产品装配）注入 list；
 * 平台不认识任何模块 id 或领域规则。这里只负责：把读口挂到 host 上，保证「信号与它的分析状态」
 * 一次读出来，以及把 producer 列表接到分发器上。
 */
export type SignalAnalysisReader = GenericSignalAnalysisReader<SignalTriggerLedgerState>

export type ModuleSignalAttachHost<
  ModuleId extends string,
  TProducer extends ModuleSignalProducerLike<SignalWithWindow<ModuleId>>
> = ModuleSignalDispatchHost<SignalWithWindow<ModuleId>, TProducer> & {
  addSignalAnalysisReader: (reader: SignalAnalysisReader) => void
  queryModuleSignalRead: (input: Readonly<{ asOf: string }>) => Promise<ModuleSignalAnalysisRead>
}

export function attachModuleSignals<
  ModuleId extends string,
  TProducer extends ModuleSignalProducerLike<SignalWithWindow<ModuleId>>
>(
  host: ModuleSignalAttachHost<ModuleId, TProducer>,
  input: Readonly<{
    producers: TProducer[]
    isCanonicalAsOf: (value: unknown) => boolean
  }>
): void {
  let analysisReader: SignalAnalysisReader | undefined
  host.addSignalAnalysisReader = (reader) => { analysisReader = reader }
  // A separate method, never a change to the old one: the callers switch together, later.
  host.queryModuleSignalRead = async (queryInput) => {
    const entries = await host.queryModuleSignals(queryInput)
    // 没挂读口不是「读到了但没有状态」，而是这一版根本读不了状态：装配缺了（老进程、半更新）。
    // 报 `contract-invalid`，句子说「这次没查到」——绝不说「下次刷新会再读」，那对装配缺失是不成立的承诺。
    if (!analysisReader) return { state: 'unavailable', failureCode: 'contract-invalid' }
    const changeHashes = [...new Set(entries.map(entry => entry.signal.dedupeKey))]
    const rows = analysisReader.rows(changeHashes)
    const runs = analysisReader.runs(rows.flatMap(row => row.analysisRunId ? [row.analysisRunId] : []))
    return assembleSignalAnalysisRead({
      signals: entries,
      droppedInvalid: 0,
      store: { listLatestSignalLedgerStates: () => rows, getRunsByIds: () => runs },
      analysisOffByReader: await analysisReader.analysisOffByReader()
    })
  }
  attachModuleSignalDispatch(host, input.producers, input.isCanonicalAsOf)
}
