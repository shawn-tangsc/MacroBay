/**
 * we-media 自己的稳定 id（2026-12-18 W2）。
 *
 * 这里**只放 id**：谁是主笔、蛇的 actorKey。显示名/emoji 不在这里抄一份——那是角色表的事，
 * 装配期经 `agents/agentDirectory` 从名册送进来。
 *
 * 巳蛇与六写手的声明已在 `we-media/agents/`，这两个常量从声明派生；产品只读本包公开入口。
 */
export const SNAKE_ACTOR_KEY = 'zodiac-snake'

/** 版面风格 → 写手 agentId（白鳞不在里面：它对应「三候选」那一步）。 */
export const POST_WRITER_ID_BY_STYLE = Object.freeze({
  qinglin: 'publish-writer-qinglin',
  molin: 'publish-writer-molin',
  jinlin: 'publish-writer-jinlin'
} as const)

export type PostWriterStyle = keyof typeof POST_WRITER_ID_BY_STYLE
