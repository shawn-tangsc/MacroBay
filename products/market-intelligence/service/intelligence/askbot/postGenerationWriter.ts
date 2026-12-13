/**
 * 「本单写手」怎么定（2026-12-13 用户定；2026-12-14 真机修）：
 * **先初判、按版面选人，同一单全程同一个人**。
 *
 * 认人顺序（2026-12-14 真机：初判写「版面定死深度，写手是本单的墨鳞 · 深度」，旧正则只认
 * 「版面：深度」紧邻写法 → 认不出 → 静默兜成快讯并冻结，五步全错、催办还去催青鳞）：
 * 1. **先认写手名**：初判里点到 青鳞／墨鳞／金鳞 任一个，就是它（名字优先于版面词）；
 * 2. **再认版面词**：快讯／深度／盘口 在初判里任意位置出现都算，取**第一次出现**的那一档；
 * 3. **认不出不许静默兜底**：返回 undefined，由调用方「不冻结、群里问一次」；
 *    问过仍认不出才按快讯兜底，且必须留痕（styleDefaulted）并在群里说清「按快讯兜的」。
 *
 * 版面→写手映射只在这一处：快讯→青鳞、深度→墨鳞、盘口→金鳞（写手 id 只读 `WRITER_ID_BY_STYLE`）。
 * 步骤表里写手那几步写占位名 `本单写手`，运行时用 `resolveActor` 钩子换成真名；
 * 记录、详情、交接一律写真名，占位只活在步骤表与公告里。
 */
import { WRITER_ID_BY_STYLE, allAgentRoles } from '../../../contracts/agentRoles'

export type WriterStyleName = keyof typeof WRITER_ID_BY_STYLE

/** 步骤表里写手那几步的占位名（真名由运行时解析；占位不许进记录）。 */
export const WRITER_SLOT_NAME = '本单写手'

/** 初判里读到的版面词 → 写手。 */
const STYLE_BY_PLAN: Readonly<Record<string, WriterStyleName>> = Object.freeze({
  快讯: 'qinglin',
  深度: 'molin',
  盘口: 'jinlin'
})

/** 没认出写手与版面时按哪只兜底：快讯（与「styleDefaulted」老口径一致），兜底必须留痕。 */
const DEFAULT_STYLE: WriterStyleName = 'qinglin'

const titleOf = (style: WriterStyleName): string =>
  allAgentRoles.find((role) => role.agentId === WRITER_ID_BY_STYLE[style])?.title ?? WRITER_ID_BY_STYLE[style]

/** 角色全名里的短名（`墨鳞 · 深度` → `墨鳞`）：初判里点名用的是短名。 */
const shortNameOf = (style: WriterStyleName): string => titleOf(style).split(' · ')[0] ?? titleOf(style)

const planWordOf = (style: WriterStyleName): string =>
  Object.keys(STYLE_BY_PLAN).find((plan) => STYLE_BY_PLAN[plan] === style) ?? '快讯'

/** 短名 → 写手：从角色表派生，别处不再手写一份名字表。 */
const STYLE_BY_NAME: Readonly<Record<string, WriterStyleName>> = Object.freeze(
  Object.fromEntries((Object.keys(STYLE_BY_PLAN) as string[]).map((plan) => [shortNameOf(STYLE_BY_PLAN[plan]!), STYLE_BY_PLAN[plan]!]))
)

/** 兜底那只的真名（兜底时群消息与日志用）。 */
export const DEFAULT_WRITER_NAME = shortNameOf(DEFAULT_STYLE)

/** 「版面 → 本单写手」这句提示只从这里取（初判要求、开场词共用，别处不再写第二份）。 */
export const PLAN_WRITER_LINE = Object.entries(STYLE_BY_PLAN)
  .map(([plan, style]) => `${plan}→${shortNameOf(style)}`)
  .join('、')

export type WriterPick = Readonly<{
  /** 认出来的写手**角色全名**（`墨鳞 · 深度`）：步骤表/记录/群里认人都用这个。 */
  name: string
  /** 短名（`墨鳞`）：日志与提示句用（初判里点名用的是短名）。 */
  short: string
  style: WriterStyleName
  /** 从哪认出来的：写手名命中 / 版面词命中（写进日志，可反查）。 */
  source: 'name' | 'plan'
  /** 版面词（快讯／深度／盘口）：落库 plan.style 用，从同一张映射派生。 */
  plan: string
}>

/** 按「先名字、再版面词」认出本单写手；认不出返回 undefined（**不兜底、不猜**）。 */
export function writerPickOf(initialText: string): WriterPick | undefined {
  // 1. 写手名优先：初判点到谁就是谁（哪怕版面词出现在更前面）。
  const nameHit = (Object.keys(STYLE_BY_NAME) as string[])
    .map((name) => ({ name, at: initialText.indexOf(name) }))
    .filter((hit) => hit.at >= 0)
    .sort((left, right) => left.at - right.at)[0]
  if (nameHit !== undefined) {
    const style = STYLE_BY_NAME[nameHit.name]!
    return { name: titleOf(style), short: nameHit.name, style, source: 'name', plan: planWordOf(style) }
  }
  // 2. 版面词：任意位置第一次出现的那一档（不要求「版面：」紧邻）。
  const planHit = Object.keys(STYLE_BY_PLAN)
    .map((plan) => ({ plan, at: initialText.indexOf(plan) }))
    .filter((hit) => hit.at >= 0)
    .sort((left, right) => left.at - right.at)[0]
  if (planHit !== undefined) {
    const style = STYLE_BY_PLAN[planHit.plan]!
    return { name: titleOf(style), short: shortNameOf(style), style, source: 'plan', plan: planHit.plan }
  }
  return undefined
}

/** 兜底那只（只有「问过仍认不出」才允许用；调用方负责留痕与群消息）。 */
export function defaultWriterPick(): WriterPick & Readonly<{ defaulted: true }> {
  return { name: titleOf(DEFAULT_STYLE), short: shortNameOf(DEFAULT_STYLE), style: DEFAULT_STYLE, source: 'plan', plan: planWordOf(DEFAULT_STYLE), defaulted: true }
}

/**
 * 认不出写手与版面时，群里问一次的那句（2026-12-14 真机：不静默兜底、也不按错的表催人）。
 * 不用内部编号，只问三档。
 */
export const WRITER_ASK_TEXT = `这单哪一档版面：${Object.keys(STYLE_BY_PLAN).join('／')}？回一句版面（也写全名），我按它选写手，不换人。`

/** 问过仍认不出、按快讯兜底时，群里必须说清的那句（兜底留痕，不假装认出来了）。 */
export const WRITER_FALLBACK_TEXT = `版面临时认不出，先按快讯兜的（写手：${DEFAULT_WRITER_NAME}）；要换档请回一句「版面：深度」这类。`

/** 只给文案用：认不出时按兜底那只的名字写（不出现在冻结逻辑里）。 */
export function writerNameOf(initialText: string): string {
  return writerPickOf(initialText)?.name ?? titleOf(DEFAULT_STYLE)
}
