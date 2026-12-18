import type { CSSProperties, ReactElement } from 'react'

import { useIdentityBadgeText } from './identityBadgeText'

import './identityBadge.css'

/**
 * 卡标题前的**身份徽记**：一个固定 22px 的框 + 一枚字形（emoji 或头像）+ 身份名。
 *
 * 组件不知道「哪个模块配哪只动物」：那是产品/能力的身份数据，从这里进（`shape` / `emoji` /
 * `color` / `label` / `avatarUrl`）。搬进平台之前它长在看板页里，只认本产品的模块 id；
 * 现在四个消费者里有三个不在同一个包里，映射表留在调用方，组件只负责画。
 *
 * 四条约束，缺一条就红：
 *
 * 1. **值只从调用方来**：emoji、色 token、名字、头像都是入参；组件里零字面量、零色值
 *    （用例会扫源码，出现一枚 emoji 或一个干支名就算第二份真源）。
 * 2. **颜色靠注入**：根节点写 `--identity-badge-color`，框的描边读它；不注入就退回
 *    `var(--border)`，十二枚色等于没用。
 * 3. **不改布局**：`inline-flex` + `flex: none`，与标题同一行；不加新行、不动标题之外的控件。
 * 4. **框固定 22px**：不跟标题字号走。头部曾经按 `1.6em` 跟字号，于是 13px 的卡是 20.8px、
 *    14px 的卡是 22.4px，差 1.6px 一眼就看得出；框固定后左缘天然对齐。
 *    这是**卡面这一档**，不和时间轴那 26px 并档。
 */

/** 框的三档形状：圆（常规来源）、方（非运行来源）、虚线圈（判不出来）。 */
export const IDENTITY_BADGE_SHAPES = ['circle', 'square', 'dashed'] as const

export type IdentityBadgeShape = (typeof IDENTITY_BADGE_SHAPES)[number]

/** 一次身份的全部显式数据：组件不查表、不猜、不兜底画图。 */
export type IdentityBadgeData = Readonly<{
  shape: IdentityBadgeShape
  /** 字形（系统 emoji）。有 `avatarUrl` 时只画头像，emoji 不再画——图与字叠着会挤。 */
  emoji: string
  /**
   * 色 token 名，**不带 `var()`、带 `--`**（例如 `--accent`）；组件渲染成 `var(<color>)`。
   * 不收色值：框色要跟着主题走，写死 `#rrggbb` 等于把明暗两套里的其中一套钉死。
   */
  color: string
  /** 身份名（干支名这类），由调用方按自己的语言解析好再交进来。空串表示这一档不写名字。 */
  label: string
  /** 真头像的地址；不给就退回 `emoji`。 */
  avatarUrl?: string
}>

export type IdentityBadgeProps = IdentityBadgeData & Readonly<{
  /**
   * 只画头像框，名字与分隔符交给 `IdentityBadgeName`。
   *
   * 卡头要「头像 → 灯 → 名字 · 卡名」，而灯必须夹在头像与名字之间，名字又得住进 `h2`；
   * 因此两段拆开渲染，视觉顺序由调用点的 `data-card-head` 排布给。
   */
  glyphOnly?: boolean
  /** 调用点的挂载类：合并进组件自己的类，**不替换**。 */
  className?: string
}>

/**
 * 三样都没有时整枚不出现：没有字形、没有头像、没有名字，画出来就是一个空框——
 * 「判不出来源」不许用空头像位充数（那一档是虚线圈，不是空框）。
 */
function drawsNothing(data: IdentityBadgeData): boolean {
  return data.label === '' && data.emoji === '' && data.avatarUrl === undefined
}

export function IdentityBadge({
  shape, emoji, color, label, avatarUrl, glyphOnly = false, className
}: IdentityBadgeProps): ReactElement | null {
  const separator = useIdentityBadgeText()
  if (drawsNothing({ shape, emoji, color, label, ...(avatarUrl === undefined ? {} : { avatarUrl }) })) return null
  return (
    <span
      className={className === undefined ? 'identity-badge' : `identity-badge ${className}`}
      data-identity-badge=""
      data-shape={shape}
      /* 卡头顺序的挂点：放在这里，五张卡一处生效；视觉顺序由 `identityBadge.css` 的 order 给，
         DOM 顺序仍是「徽记 → 卡名 → 灯」，读屏先念卡名再念状态词。 */
      data-card-head-mark=""
      aria-hidden="true"
      style={{ '--identity-badge-color': `var(${color})` } as CSSProperties}
    >
      <span className="identity-badge__glyph">
        {avatarUrl === undefined ? emoji : <img src={avatarUrl} alt="" />}
      </span>
      {glyphOnly ? null : <>
        <span className="identity-badge__name">{label}</span>
        <span className="identity-badge__separator">{separator()}</span>
      </>}
    </span>
  )
}

/**
 * 身份名与分隔符（「干支 · 」这一截），给标题行用。
 *
 * 它们**不带** `aria-hidden`：标题读出来就是「干支 · 卡名」，与视觉一致。
 * 名字仍由调用方给，组件不拼名字。
 */
export function IdentityBadgeName({ shape, emoji, color, label, avatarUrl }: IdentityBadgeData): ReactElement | null {
  const separator = useIdentityBadgeText()
  if (drawsNothing({ shape, emoji, color, label, ...(avatarUrl === undefined ? {} : { avatarUrl }) })) return null
  return <>
    <span className="identity-badge__name">{label}</span>
    <span className="identity-badge__separator">{separator()}</span>
  </>
}
