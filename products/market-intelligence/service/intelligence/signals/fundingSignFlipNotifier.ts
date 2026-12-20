/** 产品旧路径转发壳（derivatives 信号内容迁入能力包）：实现与句子表在 `capabilities/derivatives/`；到期随旧路径清理批删除。 */
export {
  fundingSignalNotificationPolicy,
  selectFundingSignFlipNotificationCandidates,
  buildFundingSignFlipNotificationRequest,
  createFundingSignFlipNotifier,
  createSignalledFundingSignFlipRefresh
} from '@capabilities/derivatives'
