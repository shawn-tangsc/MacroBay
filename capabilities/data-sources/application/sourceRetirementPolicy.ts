/**
 * 退役来源的统一判据：某个源已被取代、不再产生读者可见数据，相关归档/回放路径要跳过它。
 * 只保留这一处判据，调用方不各自抄 id。
 */
export const defillamaStablecoinRetiredPathPolicy = Object.freeze({
  sourceId: 'defillama-stablecoins'
})

export function isDefillamaStablecoinRetiredPath(sourceId: string): boolean {
  return sourceId === defillamaStablecoinRetiredPathPolicy.sourceId
}
