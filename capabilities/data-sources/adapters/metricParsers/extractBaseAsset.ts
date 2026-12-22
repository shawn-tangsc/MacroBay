/**
 * 币种符号归一（基础资产提取）：持仓解析器（derivatives）与行情解析器（market-watch）共用的纯函数。
 *
 * 从原 `binanceSpotMarketParser.ts` 抽出：该解析器随 G11-4 搬入 market-watch，而这条纯函数是
 * data-sources 的公开出口（多个能力包都用），不能跟着搬。
 */
export function extractBaseAsset(symbol: string): string {
  const normalized = symbol.toUpperCase()
  for (const quote of ['USDT', 'USDC', 'BUSD', 'USD', 'BTC', 'ETH']) {
    if (normalized.endsWith(quote) && normalized.length > quote.length) {
      return normalized.slice(0, -quote.length)
    }
  }
  return normalized
}
