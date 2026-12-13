/**
 * 「本单写手」怎么定（2026-12-13 用户定）：**先初判、按版面选人，同一单全程同一个人**。
 *
 * 只在这一处定义「版面 → 写手」：快讯 → 青鳞、深度 → 墨鳞、盘口 → 金鳞。
 * 步骤表里写手那几步写占位名 `本单写手`，运行时用 `resolveActor` 钩子换成真名；
 * 记录、详情、交接一律写真名，占位只活在步骤表与公告里。
 * 初判没写版面就按**快讯**并让调用方记一笔 `styleDefaulted`（不猜、不静默）。
 *
 * 写手 id 不在这里写死：只读 `WRITER_ID_BY_STYLE`（Q0.5 守卫：别处写死即红）。
 */
import { WRITER_ID_BY_STYLE, allAgentRoles } from '../../../contracts/agentRoles'

export type WriterStyleName = keyof typeof WRITER_ID_BY_STYLE

/** 步骤表里写手那几步的占位名（真名由运行时解析；占位不许进记录）。 */
export const WRITER_SLOT_NAME = '本单写手'

/** 初判里读到的版面词 → 写手。顺序也决定下面那句提示的写法。 */
const STYLE_BY_PLAN: Readonly<Record<string, WriterStyleName>> = Object.freeze({
  快讯: 'qinglin',
  深度: 'molin',
  盘口: 'jinlin'
})

/** 没写版面时按哪只：快讯（快讯是最短、最省的那一档，与「styleDefaulted」老口径一致）。 */
const DEFAULT_STYLE: WriterStyleName = 'qinglin'

const titleOf = (style: WriterStyleName): string =>
  allAgentRoles.find((role) => role.agentId === WRITER_ID_BY_STYLE[style])?.title ?? WRITER_ID_BY_STYLE[style]

/** 「版面 → 本单写手」这句提示只从这里取（初判要求、开场词共用，别处不再写第二份）。 */
export const PLAN_WRITER_LINE = Object.entries(STYLE_BY_PLAN)
  .map(([plan, style]) => `${plan}→${titleOf(style).split(' · ')[0] ?? titleOf(style)}`)
  .join('、')

/** 初判里挑的版面：读不到就是 undefined（调用方按 DEFAULT_STYLE 兜，并记 styleDefaulted）。 */
export const planOf = (initialText: string): string | undefined =>
  /版面\s*[：:]?\s*(快讯|深度|盘口)/u.exec(initialText)?.[1]

/** 这一单的写手（真名）：只看初判那一句，读不到版面就按快讯并标 defaulted。 */
export const writerMemberOf = (initialText: string): Readonly<{ id: string; name: string; defaulted: boolean }> => {
  const plan = planOf(initialText)
  const style = plan === undefined ? DEFAULT_STYLE : (STYLE_BY_PLAN[plan] ?? DEFAULT_STYLE)
  return Object.freeze({ id: '', name: titleOf(style), defaulted: plan === undefined })
}
