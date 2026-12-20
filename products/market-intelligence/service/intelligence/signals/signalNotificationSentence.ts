/** 产品旧路径转发壳（signals 机制批）：信号通知成品句子的领域话术与业务校验已回到产出信号的能力包
 * （ETF 资金流 → funds-ledger；持仓骤降 / 费率符号反转 → derivatives），拼句机制在
 * `platform/notifications/contracts/signalNotificationSentence.ts`。到期随旧路径清理批删除。 */
export {
  renderEtfFlowAnomalySentence,
  type EtfFlowAnomalySentenceInput
} from '@capabilities/funds-ledger/browser'
export {
  renderFundingSignFlipSentence,
  renderOpenInterestSentence,
  type FundingSignFlipSentenceInput,
  type OpenInterestSentenceInput
} from '@capabilities/derivatives/browser'
