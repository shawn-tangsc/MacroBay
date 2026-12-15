/**
 * 「还有哪些同名角色」（2026-12-10 从 `bypassEmbedAskBot.ts` 抽出来）：重置会留下
 * 「戌狗 · 永续持仓 · 2026-12-10 12:47 GMT+8」这种改名副本，`ask-bot-resolved` 那行要能
 * 看出**为什么选了这一个**，而不是只报一个 id。
 */

/** 与本单请求名相同、或以「<名字> · 」开头的花名册条目：后者就是重置留下的历史副本。 */
export function sameNameCandidates(
  requestedName: string,
  bots: readonly Readonly<{ id: string; name: string }>[]
): Array<{ id: string; name: string }> {
  const name = requestedName.trim()
  if (name === '') return []
  return bots
    .filter((bot) => bot.name === name || bot.name.startsWith(`${name} · `))
    .map((bot) => ({ id: bot.id, name: bot.name }))
}
