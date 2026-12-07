/**
 * 结论推送正文的几处**纯文本**判据：句末位置、理由截一半、原文链接怎么附。
 *
 * 从 `analysisConclusionPush` 抽出来的原因只有体积（那个文件再次顶到 500 行硬线），而这几件
 * 都是与通知投递无关的字符串处理，单独读得懂也单独测得动。
 */

/** 第一个句末标点之后的位置（与 `splitConclusionLines` 的句末定义同一套字符）；没有句末返回 undefined。 */
export function firstSentenceEnd(text: string): number | undefined {
  const ENDS = /[。！？!?]|\.(?=\s|$)/g
  const match = ENDS.exec(text)
  return match === null ? undefined : (match.index ?? 0) + match[0].length
}

/** 理由只留前半句：第一个逗号/分号/句号之前的那一截；没有标点就整句。 */
export function firstClause(text: string): string {
  const match = /^[^，,；;。.!?！？]*/.exec(text)
  const clause = (match?.[0] ?? '').trim()
  return clause.length > 0 ? clause : text
}

/**
 * 原文链接：**独立一行**贴在正文末尾（舆情解读那条）。
 *
 * 不拼 markdown 链接——渠道对 markdown 的支持不一致，方括号在纯文本渠道里就是噪声；裸 URL 在各家
 * 聊天里都会被自动识别成可点的链接，一个写法两种渠道都成立。
 *
 * 不是 http(s) 的一律不附：**宁可没有链接，也不印一个点了没用的东西**，更不印空括号。
 */
export function appendSourceUrl(text: string, sourceUrl: string | undefined): string {
  const url = sourceUrl?.trim()
  if (url === undefined || !/^https?:\/\/\S+$/u.test(url)) return text
  return `${text}\n\n${url}`
}
