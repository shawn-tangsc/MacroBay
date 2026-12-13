/**
 * 深评选题包（Chief 2026-12-12 派，数据侧）。
 *
 * 申猴判「转深评」之后，把这条选题打成包交给巳蛇线写深度稿。包只装**已经有的事实**：
 * 事实句、标签、读数核对结果、影响市场、受众与价值句、原文地址、快照计数、快评正文、
 * 申猴给的一句理由。缺哪块就**不带那个键**，绝不补空串、不写「未提供」。
 *
 * 用户 2026-12-13 撤掉每日 2 条上限：**控量必须靠判据，不靠配额**；历史 `over-cap`
 * 行只作记录保留（读侧仍认），新转出不再产生。落库与状态机在 `store/newsDeepReviewStore.ts`。
 */

export type NewsDeepReviewReadingVerdict = 'match' | 'mismatch' | 'missing' | 'unparsable'

export type NewsDeepReviewReading = Readonly<{
  metric: string
  /** 新闻里写的值；没写就不带这一格。 */
  claimed?: string
  /** 快照里此刻读到的值；快照没有就不带。 */
  snapshotValue?: string
  verdict: NewsDeepReviewReadingVerdict
  note?: string
}>

export type NewsDeepReviewTags = Readonly<{
  eventKind?: string
  impactTargets?: readonly string[]
  entities?: readonly string[]
}>

export type NewsDeepReviewAudience = Readonly<{ who: string; valueLine?: string }>

export type NewsDeepReviewSnapshot = Readonly<{
  asOf?: string
  factsCount?: number
  evidenceCount?: number
}>

/** 调用方给的宽松形状：可选字段允许缺席或空串，builder 负责收成「有就带、没有就不带」。 */
export type NewsDeepReviewPackageInput = Readonly<{
  runId: string
  itemId: string
  title: string
  createdAt: string
  facts?: string
  tags?: NewsDeepReviewTags
  readings?: readonly NewsDeepReviewReading[]
  marketImpacts?: readonly string[]
  audience?: NewsDeepReviewAudience
  sourceUrl?: string
  snapshot?: NewsDeepReviewSnapshot
  quickRead?: string
  reason?: string
}>

/** 落库与转出的包：身份四格必填，其余有就带。 */
export type NewsDeepReviewPackage = Readonly<{
  runId: string
  itemId: string
  title: string
  createdAt: string
  facts?: string
  tags?: NewsDeepReviewTags
  readings?: readonly NewsDeepReviewReading[]
  marketImpacts?: readonly string[]
  audience?: NewsDeepReviewAudience
  sourceUrl?: string
  snapshot?: NewsDeepReviewSnapshot
  quickRead?: string
  reason?: string
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const stringsOf = (value: readonly string[] | undefined): readonly string[] =>
  (value ?? []).map((entry) => entry.trim()).filter((entry) => entry !== '')

function tagsOf(tags: NewsDeepReviewTags | undefined): NewsDeepReviewTags | undefined {
  if (tags === undefined) return undefined
  const eventKind = textOf(tags.eventKind)
  const impactTargets = stringsOf(tags.impactTargets)
  const entities = stringsOf(tags.entities)
  if (eventKind === '' && impactTargets.length === 0 && entities.length === 0) return undefined
  return Object.freeze({
    ...(eventKind === '' ? {} : { eventKind }),
    ...(impactTargets.length === 0 ? {} : { impactTargets }),
    ...(entities.length === 0 ? {} : { entities })
  })
}

function readingsOf(readings: readonly NewsDeepReviewReading[] | undefined): readonly NewsDeepReviewReading[] | undefined {
  const kept = (readings ?? []).flatMap((entry) => {
    const metric = textOf(entry.metric)
    if (metric === '') return []
    const claimed = textOf(entry.claimed)
    const snapshotValue = textOf(entry.snapshotValue)
    const note = textOf(entry.note)
    return [Object.freeze({
      metric,
      verdict: entry.verdict,
      ...(claimed === '' ? {} : { claimed }),
      ...(snapshotValue === '' ? {} : { snapshotValue }),
      ...(note === '' ? {} : { note })
    })]
  })
  return kept.length === 0 ? undefined : kept
}

function audienceOf(audience: NewsDeepReviewAudience | undefined): NewsDeepReviewAudience | undefined {
  if (audience === undefined) return undefined
  const who = textOf(audience.who)
  const valueLine = textOf(audience.valueLine)
  // 没有「谁」的受众块没有主语，单独一句价值句交给巳蛇也读不出来：整块不写。
  if (who === '') return undefined
  return Object.freeze({
    who,
    ...(valueLine === '' ? {} : { valueLine })
  })
}

function snapshotOf(snapshot: NewsDeepReviewSnapshot | undefined): NewsDeepReviewSnapshot | undefined {
  if (snapshot === undefined) return undefined
  const asOf = textOf(snapshot.asOf)
  const factsCount = Number.isInteger(snapshot.factsCount) && (snapshot.factsCount ?? -1) >= 0 ? snapshot.factsCount : undefined
  const evidenceCount = Number.isInteger(snapshot.evidenceCount) && (snapshot.evidenceCount ?? -1) >= 0 ? snapshot.evidenceCount : undefined
  if (asOf === '' && factsCount === undefined && evidenceCount === undefined) return undefined
  return Object.freeze({
    ...(asOf === '' ? {} : { asOf }),
    ...(factsCount === undefined ? {} : { factsCount }),
    ...(evidenceCount === undefined ? {} : { evidenceCount })
  })
}

/**
 * 收成可落库的包。身份四格（runId / itemId / title / createdAt）缺一格就返回 `undefined`：
 * 没有身份的包交给巳蛇也追不回来，宁可这一条不转，也不造一个只能在库里躺着的孤儿。
 * 其余字段「有就带、没有就不带」，空数组与空串一律当缺席。
 */
export function buildNewsDeepReviewPackage(input: NewsDeepReviewPackageInput): NewsDeepReviewPackage | undefined {
  const runId = textOf(input.runId)
  const itemId = textOf(input.itemId)
  const title = textOf(input.title)
  const createdAt = textOf(input.createdAt)
  if (runId === '' || itemId === '' || title === '' || createdAt === '') return undefined
  const facts = textOf(input.facts)
  const sourceUrl = textOf(input.sourceUrl)
  const quickRead = textOf(input.quickRead)
  const reason = textOf(input.reason)
  const marketImpacts = stringsOf(input.marketImpacts)
  const tags = tagsOf(input.tags)
  const readings = readingsOf(input.readings)
  const audience = audienceOf(input.audience)
  const snapshot = snapshotOf(input.snapshot)
  return Object.freeze({
    runId,
    itemId,
    title,
    createdAt,
    ...(facts === '' ? {} : { facts }),
    ...(tags === undefined ? {} : { tags }),
    ...(readings === undefined ? {} : { readings }),
    ...(marketImpacts.length === 0 ? {} : { marketImpacts }),
    ...(audience === undefined ? {} : { audience }),
    ...(sourceUrl === '' ? {} : { sourceUrl }),
    ...(snapshot === undefined ? {} : { snapshot }),
    ...(quickRead === '' ? {} : { quickRead }),
    ...(reason === '' ? {} : { reason })
  })
}
