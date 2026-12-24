/**
 * 博主帖「信息价值」题面（r55 PRD §十二 12.1，2026-12-25）。
 *
 * 只问一件事：这条博主帖有没有可保留的信息价值？与 `affects`/lead 分开（affects 问会不会影响
 * 价格交易）；**不写关键词/正则表**，代码只认返回的闭集 token（保留/淘汰）。上下文与 lead 判定
 * 同形：博主、发布时间、原帖链接、正文前 2000 字。
 */
export const BLOGGER_VALUE_QUESTION =
  '这条博主帖有没有可保留的信息价值？保留 = 提供了实质事件、数据、机制、或可核验的观点/分析/判断/争议'
  + '（新闻进展、行业或市场数据、政策/项目机制解释、有依据的预测/反驳、有信息量的技术/链上分析等）；'
  + '即使不直接影响价格也保留。淘汰 = 推广/返利/邀请链接/抽奖/活动、纯情绪/口号/玩笑/无实质内容、'
  + '纯个人仓位/盈亏/单地址链上快照且无市场意义（如晒空单/晒仓位）、与市场无关的内容。'
  + '只回「保留」或「淘汰」，不要解释。'

export function bloggerValueQuestion(input: Readonly<{
  handle: string
  postedAt: string
  url: string
  text: string
}>): string {
  const handle = input.handle.replace(/^@+/u, '')
  return [
    BLOGGER_VALUE_QUESTION,
    '',
    `博主：@${handle}`,
    `发布时间（UTC）：${input.postedAt}`,
    `原帖链接：${input.url}`,
    `帖子正文：\n${input.text.slice(0, 2000)}`
  ].join('\n')
}
