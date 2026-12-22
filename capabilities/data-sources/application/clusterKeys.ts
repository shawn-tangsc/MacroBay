/**
 * 聚类键的纯字符串拼装：adapter 与聚类解析共用，不依赖聚类记录的类型形状。
 */
export function buildStatuspageClusterKey(vendorIncidentId: string): string {
  return `statuspage:${vendorIncidentId}`
}

export function buildExchangeAnnouncementClusterKey(sourceId: string, canonicalKey: string): string {
  return `exchange:${sourceId}:${canonicalKey}`
}
