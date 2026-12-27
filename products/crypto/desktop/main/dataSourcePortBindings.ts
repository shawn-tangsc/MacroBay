/**
 * 生产启动期的数据源端口绑定（架构 2026-12-27 §0）：
 * 各能力把采集解析器搬进自己的 `install*DataSourcePorts()` 后，生产装配必须真的调用它们；
 * 这里在能力运行时 configure 之前一次装齐（幂等），并把 `onMetricWindow` 的日频序列 sink 注册进
 * data-sources 的唯一分发口（intelligence 采集管线默认走那里）。
 *
 * 只在产品主进程启动时由 `analysisRuntimeEntry.ts` 调用一次；不在测试 setup 里冒充生产接线。
 */
import { registerMetricWindowSink, type MetricWindowSinkInput } from '@capabilities/data-sources/browser'
import { installDerivativesDataSourcePorts } from '@capabilities/derivatives'
import { installLegacyCalendarPorts } from '@capabilities/event-watch'
import { installFundsLedgerDataSourcePorts } from '@capabilities/funds-ledger'
import { createMacroMarketMetricWindowSink } from '@capabilities/macro-research'
import { installMacroResearchDataSourcePorts } from '@capabilities/macro-research'
import {
  installMarketWatchDataSourcePorts,
  marketWatchMacroMarket,
  marketWatchMetricWindowSink
} from '@capabilities/market-watch'
import { installSentimentDataSourcePorts } from '@capabilities/sentiment'

let installed = false

/** 日频收盘 sink 的 store 晚绑定（market-watch runtime 建好后才有）；同一次启动里换 store 时重建闭包。 */
function registerMacroMarketWindowSink(): void {
  type MacroStore = NonNullable<ReturnType<typeof marketWatchMacroMarket>>['store']
  let boundStore: MacroStore | undefined
  let boundSink: ((input: MetricWindowSinkInput) => void) | undefined
  registerMetricWindowSink('macro-market', (input) => {
    const store = marketWatchMacroMarket()?.store
    if (store === undefined) {
      console.warn(JSON.stringify({
        marker: 'MI_MACRO_MARKET_WINDOW_SINK_SKIPPED', sourceId: input.sourceId, reason: 'market-watch-runtime-unavailable'
      }))
      return
    }
    if (boundStore !== store || boundSink === undefined) {
      boundStore = store
      boundSink = createMacroMarketMetricWindowSink({ store })
    }
    boundSink(input)
  })
}

export function installDataSourcePortBindings(): void {
  if (installed) return
  installed = true
  installDerivativesDataSourcePorts()
  installLegacyCalendarPorts()
  installFundsLedgerDataSourcePorts()
  installMacroResearchDataSourcePorts()
  installMarketWatchDataSourcePorts()
  installSentimentDataSourcePorts()
  registerMacroMarketWindowSink()
  // CoinGecko 总市值 / BTC 市占率的 10 分钟序列 sink（市场状态 d13e92651 导出）：
  // 每轮 coingecko-market 采集经 onMetricWindow 唯一分发口写进能力自有序列库。
  registerMetricWindowSink('coingecko-global', marketWatchMetricWindowSink)
}

/** 只给用例/热重载：允许显式重装一次（生产只调用一次）。 */
export function resetDataSourcePortBindingsInstalledForTests(): void {
  installed = false
}
