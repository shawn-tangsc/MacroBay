/**
 * 分析输出可选观点卡（`postCard`）：存在=分析师决定送进观点池，缺席或空=不送。
 *
 * 只查形状（`{ text: string }`），不设字数/措辞内容门禁；旧输出没有该键照常通过。
 * 空文本 / 空对象 / null 按「不送」忽略（不进已校验输出）；非字符串 / 非对象 / 多余键按形状拒。
 */
export type AnalysisPostCard = Readonly<{ text: string }>

/** 形状缺陷码；缺席、null、空对象、空白文本都放行（由 `withoutEmptyAnalysisPostCard` 去掉空卡）。 */
export function analysisPostCardDefect(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) return 'shape:postCard'
  const record = value as Record<string, unknown>
  if (Object.keys(record).some(key => key !== 'text')) return 'shape:postCard'
  if (record.text === undefined) return undefined
  if (typeof record.text !== 'string') return 'shape:postCard'
  return undefined
}

/** 非空文本才算一张卡；空 / 空白 / 空对象 / null 返回 undefined（不送）。 */
export function analysisPostCardOf(value: unknown): AnalysisPostCard | undefined {
  if (analysisPostCardDefect(value) !== undefined) return undefined
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const text = (value as { text?: unknown }).text
  if (typeof text !== 'string' || text.trim().length === 0) return undefined
  return Object.freeze({ text })
}

/**
 * 校验前把空 `postCard` 去掉：空=不送，避免下游把空卡当「决定送」。
 * 形状不合法的不在这里删，留给形状校验按 `shape:postCard` 拒。
 */
export function withoutEmptyAnalysisPostCard(output: unknown): unknown {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return output
  const record = output as Record<string, unknown>
  if (!Object.prototype.hasOwnProperty.call(record, 'postCard')) return output
  if (analysisPostCardDefect(record.postCard) !== undefined) return output
  if (analysisPostCardOf(record.postCard) !== undefined) return output
  const { postCard: _empty, ...rest } = record
  return rest
}
