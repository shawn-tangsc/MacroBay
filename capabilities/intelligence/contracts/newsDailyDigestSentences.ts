import {
  newsDailyDigestPolicy,
  type DailyDigestBloggerView,
  type DailyDigestContent,
  type DailyDigestHotTopic,
  type DailyDigestNewsItem,
  type NewsDailyDigestLocale
} from './newsDailyDigest'

/**
 * 每日「申猴情报摘要」的成品句子（与 `newsArrivalSentences` 同结构）。
 *
 * 文案终审（产品 PRD §3.6）：标题/理由/组标题/行模板只写这一份，通知文案表里的模板与提交请求里的
 * 成品从同一份定义对齐，不出现「表里一套、请求里一套」。成品句由能力包按 `rendered` 提交，
 * 平台不再碰文案表。
 *
 * `reasonKind: 'internal'`：理由句照交、照留档、中心里可见（记录面要能解释「为什么推了」），
 * 但**不上手机**（PRD §3.6：reason internal，手机不印）。平台按这个声明跳过它，不读句子内容猜。
 */
export type NewsDailyDigestSentences = Readonly<{
  title: string
  body: string
  reason: string
  reasonKind: 'internal'
}>

export type NewsDailyDigestTemplate = Readonly<{
  title: string
  reason: string
  sections: Readonly<{ news: string; hotTopics: string; bloggerViews: string }>
  newsLine: string
  hotTopicLine: string
  hotTopicViews: string
  hotTopicReason: string
  bloggerLine: string
}>

export const newsDailyDigestTemplates: Readonly<Record<NewsDailyDigestLocale, NewsDailyDigestTemplate>> = Object.freeze({
  'zh-CN': Object.freeze({
    title: '🐵 申猴 · 今日情报摘要',
    reason: '这是今天申猴情报的小结。',
    sections: Object.freeze({ news: '今日要闻', hotTopics: '今日热点', bloggerViews: '博主观点' }),
    newsLine: '{n}. {title} · {source}',
    hotTopicLine: '{n}. {tag}（第{rank}{views}）{reason}',
    hotTopicViews: ' · 浏览 {views}',
    hotTopicReason: '：{reason}',
    bloggerLine: '{n}. @{handle}：{summary}'
  }),
  'en-US': Object.freeze({
    title: "🐵 Monkey · Today's intelligence digest",
    reason: "A short roundup of today's intelligence from Monkey.",
    sections: Object.freeze({ news: "Today's key news", hotTopics: 'Hot topics today', bloggerViews: 'Blogger views' }),
    newsLine: '{n}. {title} · {source}',
    hotTopicLine: '{n}. {tag} (No. {rank}{views}){reason}',
    hotTopicViews: ' · {views} views',
    hotTopicReason: ': {reason}',
    bloggerLine: '{n}. @{handle}: {summary}'
  })
})

export function fillNewsDailyDigestTemplate(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (whole, key: string) => (key in vars ? vars[key]! : whole))
}

/** 浏览数千分位（数据原样，不改写）。 */
export function formatDailyDigestViews(views: number): string {
  return new Intl.NumberFormat('en-US').format(views)
}

/**
 * 一句话归一化 + 截断：折叠空白，最多 `summaryMaxChars` 字；超出时保留前 60 字并加 `…`。
 * 已截断过的串再调用结果不变（幂等），渲染层可再兜一次。
 */
export function truncateDailyDigestSummary(text: string, maxChars: number = newsDailyDigestPolicy.summaryMaxChars): string {
  const normalized = text.replace(/\s+/gu, ' ').trim()
  if (normalized.length === 0) return ''
  const chars = Array.from(normalized)
  if (chars.length <= maxChars) return normalized
  return `${chars.slice(0, maxChars).join('')}…`
}

function newsLines(items: readonly DailyDigestNewsItem[], template: NewsDailyDigestTemplate): string[] {
  const valid = items.filter((item) => item.title.trim().length > 0 && item.sourceName.trim().length > 0)
  return valid.map((item, index) => fillNewsDailyDigestTemplate(template.newsLine, {
    n: String(index + 1),
    title: item.title,
    source: item.sourceName
  }))
}

function hotTopicLines(items: readonly DailyDigestHotTopic[], template: NewsDailyDigestTemplate): string[] {
  const valid = items.filter((item) => item.tag.trim().length > 0 && Number.isFinite(item.rank))
  return valid.map((item, index) => {
    const views = typeof item.views === 'number' && Number.isFinite(item.views) && item.views >= 0
      ? fillNewsDailyDigestTemplate(template.hotTopicViews, { views: formatDailyDigestViews(item.views) })
      : ''
    const reason = item.reason !== undefined && item.reason.trim().length > 0
      ? fillNewsDailyDigestTemplate(template.hotTopicReason, { reason: item.reason.trim() })
      : ''
    return fillNewsDailyDigestTemplate(template.hotTopicLine, {
      n: String(index + 1),
      tag: item.tag,
      rank: String(item.rank),
      views,
      reason
    })
  })
}

function bloggerLines(items: readonly DailyDigestBloggerView[], template: NewsDailyDigestTemplate): string[] {
  const valid = items.flatMap((item) => {
    const handle = item.handle.replace(/^@+/u, '').trim()
    const summary = truncateDailyDigestSummary(item.summary)
    if (handle.length === 0 || summary.length === 0) return []
    return [{ handle, summary }]
  })
  return valid.map((item, index) => fillNewsDailyDigestTemplate(template.bloggerLine, {
    n: String(index + 1),
    handle: item.handle,
    summary: item.summary
  }))
}

/** 三组固定顺序；无内容组不出现；组间空一行；三组都空返回 undefined（不发空摘要）。 */
export function renderNewsDailyDigest(
  content: DailyDigestContent,
  locale: NewsDailyDigestLocale
): NewsDailyDigestSentences | undefined {
  const template = newsDailyDigestTemplates[locale]
  const sections: string[] = []
  const news = newsLines(content.news, template)
  if (news.length > 0) sections.push([template.sections.news, ...news].join('\n'))
  const hotTopics = hotTopicLines(content.hotTopics, template)
  if (hotTopics.length > 0) sections.push([template.sections.hotTopics, ...hotTopics].join('\n'))
  const bloggerViews = bloggerLines(content.bloggerViews, template)
  if (bloggerViews.length > 0) sections.push([template.sections.bloggerViews, ...bloggerViews].join('\n'))
  if (sections.length === 0) return undefined
  return { title: template.title, body: sections.join('\n\n'), reason: template.reason, reasonKind: 'internal' }
}
