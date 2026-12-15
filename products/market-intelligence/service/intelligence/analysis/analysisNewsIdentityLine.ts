import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'

/**
 * 舆情解读的第一段——**由代码拼，模型不许改写**（架构师 2026-12-02 §3；用户 2026-12-02 验收：
 * 「AI 的解释必须围绕这一条新闻走，再对市场做预测」）。
 *
 * 形状：`12-02 07:41 收到 Binance Square news：Glassnode said Bitcoin is testing the $54,000–$59,000 range`
 * 三样都来自快照里那条 `triggered-news:<itemId>` 事实：发布时刻、来源、标题。
 *
 * 为什么必须由代码拼：模型自己格式化时刻会与界面/推送的时区不一致，三处各说一个时间；
 * 而校验只需要「结论正文以这一句逐字开头」——比任何句式检查都硬，也不数段落。
 */
export type NewsIdentityLineInput = Readonly<{
  publishedAt: string
  sourceId: string
  title: string
  /** 读者时区：与界面、推送同一份。 */
  timeZone: string
}>

/** 来源显示名：注册表里的那个；认不出就照原样显示（渲染侧再标「未登记的来源」），不静默丢。 */
export function newsSourceLabelOf(sourceId: string): string {
  const definition = getIntelligenceSourceDefinition(sourceId) as { displayName?: string } | undefined
  const name = definition?.displayName?.trim()
  return name !== undefined && name.length > 0 ? name : sourceId
}

/** `12-02 07:41` —— 月日与时分，按读者时区。 */
export function newsIdentityStamp(publishedAt: string, timeZone: string): string {
  const date = new Date(publishedAt)
  if (Number.isNaN(date.getTime())) return publishedAt
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(date)
  const pick = (type: string) => parts.find(part => part.type === type)?.value ?? ''
  return `${pick('month')}-${pick('day')} ${pick('hour')}:${pick('minute')}`
}

export function buildNewsIdentityLine(input: NewsIdentityLineInput): string {
  return `${newsIdentityStamp(input.publishedAt, input.timeZone)} 收到 ${newsSourceLabelOf(input.sourceId)}：${input.title.trim()}`
}
