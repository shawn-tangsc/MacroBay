/**
 * we-media 的角色显示名登记（2026-12-18 W2）。
 *
 * 能力包不认识产品角色表：群里显示名（`巳蛇 · 新闻编辑部` 这种）与 emoji 由装配期送进来。
 * 单源仍是产品 `contracts/agentRoles.ts`；等 W6 把巳蛇与六写手的声明搬进本包之后，这里改由声明填。
 *
 * 没登记＝查不到：调用方走各自既有的「不在名册里」分支并记日志，不编一个名字。
 */
export type PostAgentInfo = Readonly<{
  agentId: string
  /** 群里显示名（角色表 `title`）。 */
  title: string
  /** 英文短名（角色表 `en`）。 */
  en: string
  /** 干支名（角色表 `zh`，如「巳蛇」）——详情里按真名认人时要用。 */
  zh: string
  emoji: string
}>

let directory: readonly PostAgentInfo[] = Object.freeze([])

export function registerPostAgentDirectory(list: readonly PostAgentInfo[]): void {
  directory = Object.freeze(list.map((agent) => Object.freeze({ ...agent })))
}

export function postAgentInfoOf(agentId: string): PostAgentInfo | undefined {
  return directory.find((agent) => agent.agentId === agentId)
}

export function postAgentIdByTitle(title: string): string | undefined {
  return directory.find((agent) => agent.title === title)?.agentId
}

/** 这个名字是不是某位已登记角色的真名（`title` 或 `zh`）；认不出来就不要把内部标识露到屏上。 */
export function isPostAgentName(name: string): boolean {
  const trimmed = name.trim()
  if (trimmed === '') return false
  return directory.some((agent) => agent.title === trimmed || agent.zh === trimmed)
}
