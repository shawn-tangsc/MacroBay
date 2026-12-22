/**
 * 信号 producer 的分发机制：一个 tick 一次并行读，每条腿自成成败，一条抛错不拖垮其他腿。
 * 具体有哪些腿、各自的规则与读口由调用方（产品/能力装配）提供。
 */
export type ModuleSignalProducerLike<TEntry> = Readonly<{
  query: (input: Readonly<{ asOf: string }>) => Promise<readonly TEntry[]>
}>

export type ModuleSignalDispatchHost<TEntry, TProducer extends ModuleSignalProducerLike<TEntry>> = {
  addModuleSignalProducer: (producer: TProducer) => void
  queryModuleSignals: (input: Readonly<{ asOf: string }>) => Promise<readonly TEntry[]>
}

export function attachModuleSignalDispatch<
  TEntry,
  TProducer extends ModuleSignalProducerLike<TEntry>
>(
  host: ModuleSignalDispatchHost<TEntry, TProducer>,
  producers: TProducer[],
  isCanonicalAsOf: (value: unknown) => boolean
): void {
  host.addModuleSignalProducer = (producer) => { producers.push(producer) }
  host.queryModuleSignals = async (queryInput) => {
    if (!isCanonicalAsOf(queryInput?.asOf)) return []
    // One leg that throws must not take the others down: each producer answers for itself, and a
    // failed read is already reported as an `unavailable` signal by the leg that owns it.
    const perProducer = await Promise.all(producers.map(async (producer) => {
      try {
        return await producer.query({ asOf: queryInput.asOf })
      } catch (error) {
        console.error('[signals] producer threw:', error instanceof Error ? `${error.name}: ${error.message}` : String(error))
        return []
      }
    }))
    return perProducer.flat()
  }
}
