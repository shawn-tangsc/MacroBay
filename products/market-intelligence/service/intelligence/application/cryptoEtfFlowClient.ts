/** 产品旧路径转发壳（application 第三批）：CryptoETF 流量客户端已迁入 `capabilities/funds-ledger/etf/cryptoEtfFlowClient.ts`；到期随旧路径清理批删除。 */
export {
  createCryptoEtfFlowClient,
  type CryptoEtfAssetReading,
  type CryptoEtfBodyResult,
  type CryptoEtfConnectionTest,
  type CryptoEtfFlowClientDeps,
  type CryptoEtfFlowFailureCode,
  type CryptoEtfFlowWindow
} from '@capabilities/funds-ledger'
