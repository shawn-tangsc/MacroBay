/**
 * 产品旧路径转发壳（A5）：持仓强平代理信号已迁入
 * `capabilities/derivatives/analysis/openInterestSignals.ts`。
 * 到期：A9 收口删产品 analysis/、signals 旧壳时删除；当前保留给旧引用与产品集成用例零改。
 */
export {
  openInterestShortSignalRule,
  openInterestSignalRule,
  openInterestSignalsFromHistory
} from '@capabilities/derivatives/browser'
