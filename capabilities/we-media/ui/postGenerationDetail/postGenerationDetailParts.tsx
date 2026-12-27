import { useState, type ReactElement, type ReactNode } from 'react'

import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'

import { isPostAgentName } from '../../agents/agentDirectory'
import { PREP_ITEM_NAMES, type PrepItemName } from '../../contracts/postGenerationItems'
import type { PostGenerationBrief } from '../../contracts/postGenerationBrief'
import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'

/**
 * 生成帖子详情的零件（2026-12-14 界面设计定稿规格）：
 * 组框、一行「标签：值」、缺项小牌、原文行、角色名兜底。
 *
 * 页里只用共用样式类（`post-run__*`），不新建样式类——共享 CSS 有 sha256 守卫。
 */
export type Resolve = (key: string, params?: Record<string, string | number>) => string

export const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** 开工前 12 项的**标签键**：项名取 canonical 名单，不再写第二份键表（2026-12-14 修现网缺陷）。 */
export const PREP_LABEL_KEYS: Readonly<Record<PrepItemName, string>> = Object.freeze({
  素材: POST_RUN_TEXT.prep.material,
  问题: POST_RUN_TEXT.prep.question,
  受众与标的: POST_RUN_TEXT.prep.audience,
  传导: POST_RUN_TEXT.prep.conduction,
  关键读数: POST_RUN_TEXT.prep.readings,
  论证: POST_RUN_TEXT.prep.args,
  简报: POST_RUN_TEXT.prep.brief,
  逻辑大纲: POST_RUN_TEXT.prep.outline,
  钱怎么办: POST_RUN_TEXT.prep.money,
  身份: POST_RUN_TEXT.prep.identity,
  心情: POST_RUN_TEXT.prep.mood,
  体裁: POST_RUN_TEXT.prep.layout,
  // 动笔前三样分析：顺序固定在末尾（2026-12-15 用户「开工吧」）。
  痛点: POST_RUN_TEXT.prep.pain,
  痒点: POST_RUN_TEXT.prep.itch,
  爽点: POST_RUN_TEXT.prep.payoff
})

/**
 * 「开工前」这一块画几行（界面设计 2026-12-15 签的口径）：**只画卡面 14 项**。
 * 契约是 15 个键（卡面 14＋单独一棒交的「逻辑大纲」），但大纲在 ⑥ 已经画过一遍——
 * 这块再铺一次就是同一段原文上屏两次。契约不动，这里只是显示名单。
 */
export const PREP_NAMES: readonly PrepItemName[] = Object.freeze(
  PREP_ITEM_NAMES.filter((name) => name !== '逻辑大纲')
)

/**
 * 本页的分组**默认展开**（用户 2026-12-13「给我完全展开呀」，Chief 2026-12-14 再确认），仍可点击收起。
 * 只在本页用受控 state 实现——不改 CollapsibleGroup 的全局默认，也不碰共享 CSS（发稿单那页有签字）。
 */
export function ExpandedGroup(props: Readonly<{
  titleKey: string
  metaText?: string
  resolveText: Resolve
  children: ReactNode
}>): ReactElement {
  const [open, setOpen] = useState(true)
  // 两种形态分开写：`metaText` 在联合类型里是可选的，用 spread 传会让 TS 挑不出分支。
  if (props.metaText === undefined) {
    return (
      <CollapsibleGroup titleKey={props.titleKey} resolveText={props.resolveText} open={open} onOpenChange={setOpen}>
        {props.children}
      </CollapsibleGroup>
    )
  }
  return (
    <CollapsibleGroup titleKey={props.titleKey} metaText={props.metaText} resolveText={props.resolveText} open={open} onOpenChange={setOpen}>
      {props.children}
    </CollapsibleGroup>
  )
}

/** 缺项：用发稿单同一枚虚线小牌（`.post-run__unrec`），不写纯文本。 */
export function Unrecorded({ resolveText }: Readonly<{ resolveText: Resolve }>): ReactElement {
  return <span className="post-run__unrec">{resolveText(POST_RUN_TEXT.unrecorded)}</span>
}

/**
 * 三种缺态里的两种（第三种是块级错误态，见判断那一块）：
 * - `field`：老行没有 `schema`，我们这边**字段没落** → 虚线牌 + 12px muted 说明；
 * - `run`：新行（schema: 2）里这个键是 `null`，**这一单没记** → 只要一段中性说明，不堆牌。
 */
export type MissingMode = 'field' | 'run'

export function Missing({ mode, resolveText }: Readonly<{ mode: MissingMode; resolveText: Resolve }>): ReactElement {
  if (mode === 'field') {
    return (
      <>
        <span className="post-run__unrec">{resolveText(POST_RUN_TEXT.unrecorded)}</span>
        <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.unrecordedWhy.field)}</span>
      </>
    )
  }
  return <span className="post-run__tl-ms">{resolveText(POST_RUN_TEXT.unrecordedWhy.run)}</span>
}

/** 一行「标签：值」；没有值就走「未记录」小牌（与发稿单同一口径）。 */
export function Line({ labelKey, labelParams, value, missing, resolveText, children }: Readonly<{
  labelKey: string
  /** 标签里的实体（「第 {n} 段」这类）：句子骨架在文案表，调用点只放会变的那个字。 */
  labelParams?: Record<string, string | number>
  value?: string
  /** 有值就不看它；没值时按这两种缺态之一画（不传就画老的「未记录」牌）。 */
  missing?: MissingMode
  resolveText: Resolve
  children?: ReactNode
}>): ReactElement {
  const empty = children ?? (value === undefined || value === '' ? (missing === undefined ? <Unrecorded resolveText={resolveText} /> : <Missing mode={missing} resolveText={resolveText} />) : value)
  return (
    <div className="post-run__kv">
      <span className="post-run__k">{resolveText(labelKey, labelParams)}</span>
      <span className="post-run__v">{empty}</span>
    </div>
  )
}

/** 组里这一轮什么记录都没有：只一行中性「暂无记录」（用户 2026-12-13 拍 A）。 */
export function GroupEmpty({ resolveText }: Readonly<{ resolveText: Resolve }>): ReactElement {
  return <p className="post-run__empty">{resolveText(POST_RUN_TEXT.emptyGroup)}</p>
}

/**
 * 整组一个值都没有时的画法，**两档不许混**：
 * - 新行（schema:2）＝读到了、这一单没记 → 一行「暂无记录」；
 * - 老行（没有 schema）＝这块字段我们这边没落 → 一行「未记录 · 库里没有这个字段」，不是「暂无记录」。
 */
export function GroupAbsent({ mode, resolveText }: Readonly<{ mode: MissingMode; resolveText: Resolve }>): ReactElement {
  if (mode === 'run') return <GroupEmpty resolveText={resolveText} />
  return <p className="post-run__empty"><Missing mode="field" resolveText={resolveText} /></p>
}

const BRIEF_GROUP_COUNT = 4

function briefLinesOf(items: readonly string[] | null | undefined): string {
  if (!Array.isArray(items)) return ''
  return items
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item !== '')
    .join('\n')
}

/** 初判 brief 是否写过任何一项（整页「数据未上报」判据计入它）。 */
export function briefHasContentOf(brief: PostGenerationBrief | null | undefined): boolean {
  if (brief === null || brief === undefined) return false
  return textOf(brief.thesis) !== ''
    || briefLinesOf(brief.evidence) !== ''
    || textOf(brief.reader) !== ''
    || briefLinesOf(brief.numbers?.allow) !== ''
    || briefLinesOf(brief.numbers?.forbid) !== ''
}

/** 三棒 schema 5 的「初判 brief」组：四组五行，缺项沿用既有 Line/GroupAbsent。 */
export function BriefGroup({ brief, missing, resolveText }: Readonly<{
  brief: PostGenerationBrief | null | undefined
  missing: MissingMode
  resolveText: Resolve
}>): ReactElement {
  if (brief === null || brief === undefined) {
    return (
      <ExpandedGroup titleKey={POST_RUN_TEXT.group.brief} metaText={String(BRIEF_GROUP_COUNT)} resolveText={resolveText}>
        <GroupAbsent mode={missing} resolveText={resolveText} />
      </ExpandedGroup>
    )
  }
  return (
    <ExpandedGroup titleKey={POST_RUN_TEXT.group.brief} metaText={String(BRIEF_GROUP_COUNT)} resolveText={resolveText}>
      <div className="post-run__rows">
        <Line labelKey={POST_RUN_TEXT.brief.thesis} resolveText={resolveText} value={textOf(brief.thesis)} missing={missing} />
        <Line labelKey={POST_RUN_TEXT.brief.evidence} resolveText={resolveText} value={briefLinesOf(brief.evidence)} missing={missing} />
        <Line labelKey={POST_RUN_TEXT.brief.reader} resolveText={resolveText} value={textOf(brief.reader)} missing={missing} />
        <Line labelKey={POST_RUN_TEXT.brief.allow} resolveText={resolveText} value={briefLinesOf(brief.numbers?.allow)} missing={missing} />
        <Line labelKey={POST_RUN_TEXT.brief.forbid} resolveText={resolveText} value={briefLinesOf(brief.numbers?.forbid)} missing={missing} />
      </div>
    </ExpandedGroup>
  )
}

/**
 * 过程行只显示「内容的第一行截断」（用户 2026-12-14：「不用把内容都显示上…内容的第一行，截取几个字」）。
 * 取第一行非空内容，超过 `max` 个字符就截断加省略号；整段原文不上屏（那是无数人反馈的满屏原文）。
 * 只做显示层截断：库里存原文不动。
 */
export const STEP_SNIPPET_MAX = 20

export function firstLineSnippetOf(text: string, max: number = STEP_SNIPPET_MAX): string {
  const first = text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? ''
  if (first === '') return ''
  const chars = [...first]
  return chars.length <= max ? first : `${chars.slice(0, max).join('')}…`
}

/** 步骤名的标记形（`【素材单】…`）：首行自带这一棒的名字，就不再重复写一遍步骤名。 */
const STEP_MARKER_PREFIX = /^【[^】]{1,8}】/u

/**
 * 过程行那一格的内容：**首行不以【xx】开头时**，用 `步骤名 · 首行` 让读者（和读屏）知道这是哪一棒，
 * 不然步骤名只活在 `title` 属性里，键盘与读屏都拿不到（界面设计 2026-12-14）。
 */
export function stepCellTextOf(name: string, data: string): string {
  const snippet = firstLineSnippetOf(data)
  if (snippet === '') return textOf(name)
  const stepName = textOf(name)
  if (stepName === '' || STEP_MARKER_PREFIX.test(snippet)) return snippet
  return `${stepName} · ${snippet}`
}

/**
 * 审稿行那句话（界面设计 2026-12-14 加固）：`verdict` 只有两三个字，`reason.startsWith(verdict)`
 * 会误伤——判定「过」、理由写「过程太长，第三段要砍」时，开头那个「过」会被当重复剥掉，判决词反而没了。
 * 只在这两种情况下认「reason 已经带着判决词」：
 *   verdict 之后紧跟结尾／标点／括号／空白（「过（第 2 次审）」「过 · …」「过。」）；
 * 其余照旧 `verdict · reason` 拼。
 */
const VERDICT_BOUNDARY = /^[\s·、，,。.：:；;！!？?（）()【】\[\]]/u

export function reviewLineTextOf(verdict: string, reason: string): string {
  const head = textOf(verdict)
  const rest = textOf(reason)
  if (head === '') return rest
  if (rest === '') return head
  if (rest.startsWith(head)) {
    const next = rest.slice(head.length, head.length + 1)
    if (next === '' || VERDICT_BOUNDARY.test(next)) return rest
  }
  return `${head} · ${rest}`
}

/** 原文整段里的一行（不解析、不改写，2026-12-14 规格 §1）。 */
export function RawLines({ text }: Readonly<{ text: string }>): ReactElement | null {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  if (lines.length === 0) return null
  return (
    <>
      {lines.map((line, index) => (
        <p className="post-run__v" key={`${String(index)}-${line}`}>{line}</p>
      ))}
    </>
  )
}

/**
 * 角色名：**只认真名**（§12.5）。写手那几步由运行时换成真名；收到占位名（`本单写手`）、
 * 裸键（`zodiac-*`）或空串一律显示殿里那个「未知角色」键，不把内部标识露到屏上。
 *
 * 判据不是词表：名字必须能在这单的成员表或角色表里对上；对不上就是认不出来。
 */
export function actorDisplayOf(
  actor: string,
  members: readonly string[],
  resolveText: Resolve
): string {
  const name = textOf(actor)
  if (name === '') return ''
  if (members.includes(name)) return name
  if (isPostAgentName(name)) return name
  return resolveText(POST_RUN_TEXT.actorUnknown)
}
