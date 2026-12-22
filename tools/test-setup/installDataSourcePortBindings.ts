/**
 * 测试用：一键装好各能力的采集端口绑定（原产品 `application/dataSourcePortBindings.ts`）。
 * 只在单测里由需要解析器/配置解析器的文件显式 import 并调用；不放全局 setupFiles（避免把
 * 被 `vi.mock` 的平台模块提前实例化）。
 */
import { installDerivativesDataSourcePorts } from '@capabilities/derivatives'
import { installLegacyCalendarPorts } from '@capabilities/event-watch'
import { installFundsLedgerDataSourcePorts } from '@capabilities/funds-ledger'
import { installMacroResearchDataSourcePorts } from '@capabilities/macro-research'
import { installMarketWatchDataSourcePorts } from '@capabilities/market-watch'
import { installSentimentDataSourcePorts } from '@capabilities/sentiment'

export function installDataSourcePortBindingsForTests(): void {
  installDerivativesDataSourcePorts()
  installLegacyCalendarPorts()
  installFundsLedgerDataSourcePorts()
  installMacroResearchDataSourcePorts()
  installMarketWatchDataSourcePorts()
  installSentimentDataSourcePorts()
}
