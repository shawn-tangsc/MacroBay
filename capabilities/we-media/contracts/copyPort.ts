/**
 * 开场素材整形要用的**读者可见句子**（2026-12-18 W4）。
 *
 * 「刚刚收到消息」那一行与研判五段的栏目名，唯一来源是产品的
 * `contracts/newsInterpretationTemplateText`（服务侧模板与桌面文案表共用那一份）。
 * 能力包不 import 产品契约，改由装配期送进来——**不抄第二份**：抄一份就会与产品文案漂。
 */
export type PostKickoffCopy = Readonly<{
  /** 平台模板里「刚刚收到消息」那一行（整行去掉，不当原文）。 */
  receivedLine: string
  /** 研判的五个栏目名（中文）；它们在开场里一律不出现。 */
  sectionTitles: Readonly<{
    when: string
    what: string
    market: string
    judgement: string
    source: string
  }>
}>

let current: PostKickoffCopy | undefined

export function registerPostKickoffCopy(copy: PostKickoffCopy | undefined): void {
  current = copy === undefined ? undefined : Object.freeze({ ...copy, sectionTitles: Object.freeze({ ...copy.sectionTitles }) })
}

/** 没登记＝装配漏了：直接抛（不静默用空串，否则开场会把研判栏目当原文留下）。 */
export function currentPostKickoffCopy(): PostKickoffCopy {
  if (current === undefined) throw new Error('we-media-wiring-missing: kickoffCopy')
  return current
}
