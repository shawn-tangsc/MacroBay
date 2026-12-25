import { createHash } from 'node:crypto'

import {
  hotTopicProofSourceNameOf,
  hotTopicSourceHostnameOf,
  type HotTopicProof
} from './hotTopicProof'

/**
 * 「新上榜热点」整批通知的成品句子（r53 03 §十七，2026-12-24 产品终审）。
 *
 * 一批一条通知：标题带条数，正文按排名逐行列出；没有浏览数的那一行整段省略；
 * 手机实发 = title + 空行 + body（reason 是内部留档句，手机不印）。
 * 文案只在这里写一份——产品通知表里的静态键与提交时 rendered 的三段同源。
 */
export type HotTopicsNewArrivalLocale = 'zh-CN' | 'en-US'

/** 一批里的一行：`tag` 是页面原样（含 `#`），`discussingCount` 是页面热度读数（读者叫「浏览」）。 */
export type SquareHotTopicsNewBatchItem = Readonly<{
  rank: number
  tag: string
  discussingCount?: number
  /** 数据证明（#85）：来源+证据行；缺/不合法该条不渲染、不计数。 */
  proof?: HotTopicProof
}>

export type SquareHotTopicsNewBatch = Readonly<{
  batchKey: string
  capturedAt: string
  items: readonly SquareHotTopicsNewBatchItem[]
}>

export type SquareHotTopicsNewArrivalSentences = Readonly<{
  title: string
  body: string
  reason: string
  reasonKind: 'internal'
}>

/** 一批最多列多少条：榜单每轮最多 10 条；多出来的不列（测试与调用方共用这一处）。 */
export const SQUARE_HOT_TOPICS_NEW_BATCH_MAX_ITEMS = 10

/** 推送账本里的一条新话题（也是后续给巳蛇读口/候选同步复用的最小形状）。 */
export type SquareHotTopicsNewTopic = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  proof?: HotTopicProof
  /** 新话题账本落库时写入的 market-info（#85 证明通过后写 true；旧调用不传=null）。 */
  marketInfo?: boolean
}>

/** 新话题账本的一行：首次见到的榜单读数与抓取时刻；notifiedAt 只有推送被平台接受后才写。 */
export type SquareHotTopicsNewTopicLedgerRow = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  /** 首次见到这个 slug 的那次抓取时刻（UTC ISO）。 */
  firstCapturedAt: string
  /** 青尾 market-info 判定：true=有市场信息；false=已过滤；缺席=未判（等补问）。 */
  marketInfo?: boolean
  /** 通知第一次尝试提交的时刻（UTC ISO）；有它就不再试第二次（失败/rejected 不重推）。 */
  pushAttemptedAt?: string
  /** 通知提交被平台接受的时刻（UTC ISO）；未接受/失败就没有这一项。 */
  notifiedAt?: string
  notificationRecordId?: string
  /** 已 proven+eligible 的证明投影（#85）；旧无证明行没有这一项。 */
  proof?: HotTopicProof
}>

type NewArrivalTemplates = Readonly<{
  title: string
  reason: string
  lineWithViews: string
  lineWithoutViews: string
  sourceLine: string
}>

/** 推送证明行截断上限（#85 §7 界面定稿；按 Unicode 码点含省略号）。 */
export const SQUARE_HOT_TOPICS_NEW_PROOF_LIMITS = Object.freeze({
  evidence: Object.freeze({ 'zh-CN': 60, 'en-US': 120 }),
  source: Object.freeze({ 'zh-CN': 24, 'en-US': 48 })
})

export const hotTopicsNewArrivalTemplates: Readonly<Record<HotTopicsNewArrivalLocale, NewArrivalTemplates>> = Object.freeze({
  'zh-CN': Object.freeze({
    title: '🐵 申猴 · 新上榜热点 {count} 条',
    reason: '这一轮热点榜有新上榜的话题，推给你看看。',
    lineWithViews: '{n}. {tag}（第{rank} · 浏览 {views}）',
    lineWithoutViews: '{n}. {tag}（第{rank}）',
    sourceLine: '来源：{source} · {evidence}'
  }),
  'en-US': Object.freeze({
    title: '🐵 Monkey · {count} new hot topics',
    reason: 'New topics appeared on the hot board this round, so here they are.',
    lineWithViews: '{n}. {tag} (No. {rank} · {views} views)',
    lineWithoutViews: '{n}. {tag} (No. {rank})',
    sourceLine: 'Source: {source} · {evidence}'
  })
})

/**
 * 一批的稳定键：`sqhot:` + sha256(排序去重后的 slug).slice(0,16)。
 * 乱序不变、同批重试键一致（平台按 `square-hot-topics:new:{batchKey}` 合并）。
 */
export function squareHotTopicsNewBatchKey(slugs: readonly string[]): string {
  const sorted = [...new Set(slugs.map((slug) => slug.trim()).filter((slug) => slug.length > 0))].sort()
  const digest = createHash('sha256').update(sorted.join('\n'), 'utf8').digest('hex')
  return `sqhot:${digest.slice(0, 16)}`
}

function fill(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (whole, key: string) => (key in vars ? vars[key]! : whole))
}

function viewsText(value: number | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.trunc(value))
}

function collapseOneLine(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
}

function truncateCodePoints(value: string, maxChars: number): string {
  const chars = Array.from(value)
  if (chars.length <= maxChars) return value
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join('')}…`
}

function proofSourceOf(proof: unknown): string | undefined {
  if (proof === null || typeof proof !== 'object' || Array.isArray(proof)) return undefined
  const record = proof as Record<string, unknown>
  if (typeof record.sourceUrl !== 'string' || hotTopicSourceHostnameOf(record.sourceUrl) === undefined) return undefined
  if (record.evidenceKind !== 'fetched-article' && record.evidenceKind !== 'search-snippet') return undefined
  if (typeof record.fetchedAt !== 'string' || record.fetchedAt.trim() === '') return undefined
  if (typeof record.evidence !== 'string' || collapseOneLine(record.evidence) === '') return undefined
  const name = hotTopicProofSourceNameOf({
    ...(typeof record.sourceName === 'string' ? { sourceName: record.sourceName } : {}),
    sourceUrl: record.sourceUrl
  })
  return name === undefined ? undefined : collapseOneLine(name)
}

/** 证明行（来源+证据；空白折叠、按语言截断；缺来源/证据或不合法的证明返回 undefined）。 */
export function hotTopicProofSourceLineOf(
  proof: HotTopicProof | undefined,
  locale: HotTopicsNewArrivalLocale
): string | undefined {
  if (proof === undefined) return undefined
  const source = proofSourceOf(proof)
  if (source === undefined || source === '') return undefined
  const evidence = collapseOneLine(proof.evidence)
  if (evidence === '') return undefined
  const templates = hotTopicsNewArrivalTemplates[locale]
  return fill(templates.sourceLine, {
    source: truncateCodePoints(source, SQUARE_HOT_TOPICS_NEW_PROOF_LIMITS.source[locale]),
    evidence: truncateCodePoints(evidence, SQUARE_HOT_TOPICS_NEW_PROOF_LIMITS.evidence[locale])
  })
}

/**
 * 渲染一批：返回中英成品 `{title, body, reason}`；没有任何有效行时返回 undefined（不提交空通知）。
 * 不做内容判断：只按给定数据填模板；缺浏览数就整段省略。
 */
export function renderSquareHotTopicsNewBatch(
  batch: SquareHotTopicsNewBatch,
  locale: HotTopicsNewArrivalLocale
): SquareHotTopicsNewArrivalSentences | undefined {
  const templates = hotTopicsNewArrivalTemplates[locale]
  const lines: string[] = []
  let rendered = 0
  for (const item of batch.items) {
    const tag = item.tag.trim()
    if (tag.length === 0 || !Number.isInteger(item.rank) || item.rank <= 0) continue
    const proofLine = hotTopicProofSourceLineOf(item.proof, locale)
    if (proofLine === undefined) continue
    const views = viewsText(item.discussingCount)
    const template = views === undefined ? templates.lineWithoutViews : templates.lineWithViews
    rendered += 1
    lines.push(fill(template, {
      n: String(rendered),
      tag,
      rank: String(item.rank),
      ...(views === undefined ? {} : { views })
    }))
    lines.push(proofLine)
  }
  if (lines.length === 0) return undefined
  return {
    // lines 每条包含事实行+证明行；标题/计数按实际渲染条目数（不是行数）。
    title: fill(templates.title, { count: String(rendered) }),
    body: lines.join('\n'),
    reason: templates.reason,
    reasonKind: 'internal'
  }
}
