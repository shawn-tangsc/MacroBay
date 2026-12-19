/**
 * 事件摘录证据的通用追加机制：按条目取摘录、校验可见时刻/长度/违禁内容、去重后写进上下文。
 *
 * 平台不认识具体事件类型和事实字段；条数/长度上限、违禁判定、UTC 校验、哈希与事实/引用
 * 构造都由能力注入。
 */
export type EventEvidenceQueryRef = Readonly<{
  evidenceRefId: string
  sourceId: string
  itemId?: string | null
  visibleAt: string
  publishedAt?: string | null
  detectedAt?: string | null
  occurredAt?: string | null
  computedAt?: string | null
  excerptHash?: string
}>

export type EventEvidenceContext<
  TFact extends { factId: string },
  TContextRef extends { evidenceRefId: string }
> = Readonly<{
  asOf: string
  facts: readonly TFact[]
  evidenceRefs: readonly TContextRef[]
}>

export type EventEvidenceQuery<TQueryRef extends EventEvidenceQueryRef> = Readonly<{
  getEvidenceExcerpt(input: Readonly<{ itemId: string; asOf: string }>): Promise<Readonly<{
    evidenceRefs: readonly TQueryRef[]
    data: Readonly<{
      evidenceRef: Readonly<{ evidenceRefId: string }>
      title?: string
      excerpt?: string
    }>
  }>>
}>

export type EventEvidencePolicy<
  TFact extends { factId: string },
  TQueryRef extends EventEvidenceQueryRef,
  TContextRef extends { evidenceRefId: string }
> = Readonly<{
  maximumItems: number
  maximumExcerptCharacters: number
  isUnsafeExcerpt: (excerpt: string) => boolean
  isCanonicalUtc: (value: unknown) => value is string
  hash: (input: Readonly<{ itemId: string; excerptHash: string }>) => string
  factIdOf: (hash: string) => string
  factOf: (input: Readonly<{
    factId: string
    itemId: string
    excerpt: string
    groupType: string
    ref: TQueryRef
    asOf: string
  }>) => TFact
  evidenceRefOf: (ref: TQueryRef, itemId: string) => TContextRef
}>

export async function appendEventEvidence<
  TFact extends { factId: string },
  TQueryRef extends EventEvidenceQueryRef,
  TContextRef extends { evidenceRefId: string },
  TContext extends EventEvidenceContext<TFact, TContextRef>
>(
  context: TContext,
  group: Readonly<{ eventRefs: readonly string[]; groupType: string }>,
  query: EventEvidenceQuery<TQueryRef>,
  policy: EventEvidencePolicy<TFact, TQueryRef, TContextRef>,
  listRevisions: () => readonly { itemId: string; detectedAt: string }[] = () => []
): Promise<TContext> {
  const facts = [...context.facts]
  const evidenceRefs = [...context.evidenceRefs]
  for (const itemId of group.eventRefs.slice(0, policy.maximumItems)) {
    let result
    try { result = await query.getEvidenceExcerpt({ itemId, asOf: context.asOf }) } catch { continue }
    if (listRevisions().some(revision => revision.itemId === itemId && revision.detectedAt > context.asOf)) continue
    const ref = result.evidenceRefs.find(candidate =>
      candidate.itemId === itemId && candidate.evidenceRefId === result.data.evidenceRef.evidenceRefId)
    const excerpt = result.data.excerpt ?? result.data.title
    if (!ref || !ref.excerptHash || !policy.isCanonicalUtc(ref.visibleAt) || ref.visibleAt > context.asOf ||
      !ref.publishedAt || !policy.isCanonicalUtc(ref.publishedAt) || ref.publishedAt > context.asOf ||
      !excerpt || policy.isUnsafeExcerpt(excerpt) || excerpt.length > policy.maximumExcerptCharacters) continue
    const factId = policy.factIdOf(policy.hash({ itemId, excerptHash: ref.excerptHash }))
    if (facts.some(fact => fact.factId === factId)) continue
    facts.push(policy.factOf({ factId, itemId, excerpt, groupType: group.groupType, ref, asOf: context.asOf }))
    if (!evidenceRefs.some(candidate => candidate.evidenceRefId === ref.evidenceRefId)) {
      evidenceRefs.push(policy.evidenceRefOf(ref, itemId))
    }
  }
  return { ...context, facts, evidenceRefs }
}
