/**
 * 搬迁转发壳（W1 `funds-ledger`）：契约本体在 `capabilities/funds-ledger/contracts/etfFlows.ts`。
 *
 * 产品消费者这一轮一行不改；C8 删旧时删本文件。
 */
export {
  computeEtfCumulativeFlow,
  etfFlowAnomalyPolicy,
  etfFlowPolicy,
  etfFlowSignalOutletPolicy,
  isEtfFlowSignalOutletOpen,
  latestCompleteWindow
} from '@capabilities/funds-ledger/browser'
export type {
  EtfCumulativeFlowWindow,
  EtfFlowSignalOutlet,
  EtfFlowSignalOutletSwitch
} from '@capabilities/funds-ledger/browser'
