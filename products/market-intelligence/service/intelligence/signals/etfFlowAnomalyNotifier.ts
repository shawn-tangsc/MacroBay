/** 产品旧路径转发壳（funds-ledger 通知编排迁入能力包）：实现与句子表在 `capabilities/funds-ledger/`；到期随旧路径清理批删除。 */
export {
  ETF_SIGNAL_NOTIFICATION_PRODUCER_ID,
  buildEtfFlowAnomalySignalRequest,
  notifyEtfFlowAnomalySignals,
  type SignalNoticeSubmit
} from '@capabilities/funds-ledger'
