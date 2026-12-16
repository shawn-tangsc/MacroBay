/**
 * 读者引用进来的素材文本 → 素材 id 与新闻标题（2026-12-14 真机：id 一直在文本里，只是没人解析）。
 *
 * 为什么在平台：用它的只有 `generate_post`（平台工具体），读的就是这段文本本身。
 * **形状是世界约定，不由这里发明**：推送卡模板在 `contracts/newsInterpretationTemplateText`
 * （`刚刚收到消息：<标题>`、最末一行 `素材 id：<id>`），条目键形状是历史口径 `item-<source>:<数字id>`。
 *
 * 只认两种**确定性**形状，别的一律不猜：
 * 1. 行首标签 `素材 id：<id>` / `Item id: <id>`（中英、全半角冒号都收）；
 * 2. 正文里出现的 `item-<source>:<数字id>`。
 * 取不到就 `undefined`——**不回落「最近一条」、不按时间猜**（团队口径：「没有」与「拿不到」两态）。
 */

/** 条目键的形状（历史口径，与发布侧同一个）：`item-binance-square-news:398483682207362`。 */
const ITEM_ID_SHAPE = /\bitem-[a-z0-9][a-z0-9-]*:\d+\b/u
/** 推送卡最末那行的标签（中英两种写法，全半角冒号都收）。 */
const LABELLED_ITEM_ID = /^[ \t]*(?:素材[ \t]*id|item[ \t]*id)[ \t]*[：:][ \t]*(\S+)[ \t]*$/imu
/** 推送正文第一行：「刚刚收到消息：<新闻标题>」（模板里 `receivedLine` + 全角冒号）。 */
const RECEIVED_TITLE = /^[ \t]*(?:刚刚收到消息|just[ \t]+received)[ \t]*[：:][ \t]*(.+?)[ \t]*$/imu

/** 素材 id：先认行首标签，再认正文里的形状；都没有就是 undefined。 */
export function materialItemIdOf(text: string): string | undefined {
  const labelled = LABELLED_ITEM_ID.exec(text)?.[1]?.trim() ?? ''
  if (labelled !== '') return ITEM_ID_SHAPE.exec(labelled)?.[0]
  return ITEM_ID_SHAPE.exec(text)?.[0]
}

/** 新闻标题：推送正文里「刚刚收到消息：」后面那一句；没有就 undefined（不拿卡名顶）。 */
export function materialNewsTitleOf(text: string): string | undefined {
  const line = RECEIVED_TITLE.exec(text)?.[1]?.trim() ?? ''
  return line === '' ? undefined : line
}

/**
 * 这串是不是**推送卡名**（`🐵 申猴 · 重点舆情` 这种「<角色> · <栏目>」），不是新闻标题。
 * 判据只看形状：一个中点、两侧都短、没有句读——卡名不当标题（用户 2026-12-14）。
 */
export function looksLikeCardName(title: string): boolean {
  const text = title.trim()
  if (text === '' || text.length > 40) return false
  if (/[，。；！？,;!?]/u.test(text)) return false
  const parts = text.split(/\s*·\s*/u)
  return parts.length === 2 && parts.every((part) => part.trim().length > 0)
}
