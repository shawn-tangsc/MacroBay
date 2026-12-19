/**
 * 正文缺失时，手动解读先现场取一次正文（Chief 2026-12-11 授权接线）。
 *
 * 抓取实现留在新闻线（`createNewsSentimentEnrichmentService`），分析线只接一个方法：
 * 取到就告诉端点「继续」，取不到给具名码，读者看到的是人话，不是内部词。
 * 抽成模块只为装配文件不超体积门禁；判据本身只有一句「available > 0 才算取到」。
 */
export type NewsBodyEnrichment = Readonly<{
  enrichItems: (input: { itemIds?: string[]; limit?: number }) => Promise<Readonly<{
    processed: number; available: number; tooShort: number; failed: number; skipped: number
  }>>
}>

export function ensureBodyOf(enrichment: NewsBodyEnrichment | undefined): ((itemId: string) => Promise<
  Readonly<{ state: 'available' }> | Readonly<{ state: 'failed'; code: string }>
>) | undefined {
  if (enrichment === undefined) return undefined
  return async (itemId: string) => {
    const result = await enrichment.enrichItems({ itemIds: [itemId], limit: 1 })
    return result.available > 0
      ? { state: 'available' as const }
      : { state: 'failed' as const, code: result.failed > 0 ? 'body-fetch-failed' : 'body-empty' }
  }
}
