import type { ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { SignalWithWindow } from '@capabilities/shared-contracts'

import type { ModuleSignalQuery } from './marketStateSignalContracts'

/**
 * 本能力自建的模块信号 producer 登记表（急动 / 区间突破 / 判读变化）。
 *
 * `configureMarketWatchRuntime` 建好跨资产与判读存储后登记一次；平台/其他消费者经
 * `ports.readPorts.get('market-watch').queryModuleSignals({asOf})` 取，不在产品装配里注入。
 * 单条生产者抛错只影响它自己，不拖垮同一拍的其他腿。
 */
let producers: readonly ModuleSignalQuery[] = []

export function configureMarketWatchSignalProducers(next: readonly ModuleSignalQuery[] | undefined): void {
  producers = next === undefined ? [] : [...next]
}

export async function queryMarketWatchModuleSignals(
  input: Readonly<{ asOf: string }>
): Promise<readonly SignalWithWindow<ModuleSignalModuleId>[]> {
  const perProducer = await Promise.all(producers.map(async (producer) => {
    try {
      return await producer.query(input)
    } catch {
      return []
    }
  }))
  return perProducer.flat()
}
