/**
 * 一帖一群的**请求与回执约定**（用户 2026-12-11：「这个群的方案，今天必须给我落地了」）。
 *
 * 现实边界（已查实）：`ask_bot` 发不进群会话——所以**群里那几轮不由产品工作流跑**，
 * 工作流只做两件事：**请主 Bot 建群**、**发完请它解散**；群内的写作在群对话里发生。
 *
 * 回执没有结构化位（`ask_bot` 只回文本），所以**约定一行固定格式**：
 *  - 建群成功：回复里有一行以 `GROUP:` 开头，后面是群名；
 *  - 解散成功：一行以 `DISSOLVE:` 开头。
 *
 * **只认整行开头**：不扫整段、不做模糊匹配——写在句子里的一律不算，避免把解释当结果。
 */

export const GROUP_REPLY_PREFIX = 'GROUP:'
export const DISSOLVE_REPLY_PREFIX = 'DISSOLVE:'

export function groupNameOf(requestKey: string): string {
  return `一帖·${requestKey}`
}

/** 请主 Bot 建群的那一句（目标按**角色全名**解析：小道童一卦）。 */
export function buildGroupRequestGoal(requestKey: string): string {
  return [
    `建一个群，群名「${groupNameOf(requestKey)}」。`,
    '群成员：你自己、以及「巳蛇 · 审稿发帖」。',
    `建完只在最后回一行：${GROUP_REPLY_PREFIX}<群名>；不要解释、不要写别的行。`
  ].join('\n')
}

/** 发完解散的那一句（失败只记日志，不影响帖子已发的事实）。 */
export function buildDissolveRequestGoal(groupName: string): string {
  return [
    `把群「${groupName}」归档并解散。`,
    `做完只回一行：${DISSOLVE_REPLY_PREFIX}${groupName}`
  ].join('\n')
}

/**
 * 从回复里取群名：**只认以 `GROUP:` 开头的那一行**（去掉前缀与空白）。
 * 没这行、或前缀后为空 → `null`（调用方落回一帖一会话，标 `groupFallback`）。
 */
export function parseGroupReply(text: string): string | null {
  return firstPrefixedLine(text, GROUP_REPLY_PREFIX)
}

/** 解散回执：有 `DISSOLVE:` 行就算成；没有不算失败（解散失败只记日志）。 */
export function parseDissolveReply(text: string): boolean {
  return firstPrefixedLine(text, DISSOLVE_REPLY_PREFIX) !== null
}

function firstPrefixedLine(text: string, prefix: string): string | null {
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line.startsWith(prefix)) continue
    const value = line.slice(prefix.length).trim()
    if (value !== '') return value
  }
  return null
}
