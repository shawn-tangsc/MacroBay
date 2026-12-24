import { createHash } from 'node:crypto'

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
}>

type NewArrivalTemplates = Readonly<{
  title: string
  reason: string
  lineWithViews: string
  lineWithoutViews: string
}>

export const hotTopicsNewArrivalTemplates: Readonly<Record<HotTopicsNewArrivalLocale, NewArrivalTemplates>> = Object.freeze({
  'zh-CN': Object.freeze({
    title: '🐵 申猴 · 新上榜热点 {count} 条',
    reason: '这一轮热点榜有新上榜的话题，推给你看看。',
    lineWithViews: '{n}. {tag}（第{rank} · 浏览 {views}）',
    lineWithoutViews: '{n}. {tag}（第{rank}）'
  }),
  'en-US': Object.freeze({
    title: '🐵 Monkey · {count} new hot topics',
    reason: 'New topics appeared on the hot board this round, so here they are.',
    lineWithViews: '{n}. {tag} (No. {rank} · {views} views)',
    lineWithoutViews: '{n}. {tag} (No. {rank})'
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
  for (const item of batch.items) {
    const tag = item.tag.trim()
    if (tag.length === 0 || !Number.isInteger(item.rank) || item.rank <= 0) continue
    const views = viewsText(item.discussingCount)
    const template = views === undefined ? templates.lineWithoutViews : templates.lineWithViews
    lines.push(fill(template, {
      n: String(lines.length + 1),
      tag,
      rank: String(item.rank),
      ...(views === undefined ? {} : { views })
    }))
  }
  if (lines.length === 0) return undefined
  return {
    title: fill(templates.title, { count: String(lines.length) }),
    body: lines.join('\n'),
    reason: templates.reason
  }
}
