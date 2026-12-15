import type { ReactElement } from 'react'

import { Tooltip } from '../tooltip'
import {
  useCardStatusLightHint,
  useCardStatusLightState,
  type CardStatusLightHintKey,
  type CardStatusLightStateKey
} from './cardStatusLightText'

import './cardStatusLight.css'

/**
 * 卡片标题行末尾那颗**状态灯**（用户 2026-12-13：「绿点放大点，放在整个标题的最后，作为警告灯，
 * 每个模块卡牌的名字后面都要加上这个警告灯」）。
 *
 * 它不是 `StatusPill`：药丸是「一行状态字 + 辅助圆点」，灯是卡头里**一颗 12px 的实心亮球**，
 * 不带字、不占行。两者的语气也不同——药丸说的是「这条记录是什么状态」，灯说的是「这张卡现在能不能信」。
 *
 * 三条写进结构与类型、不靠评审：
 * - `tone` 是四个字面量的联合，第五档编译不过：卡的四态（正常 / 旧数据 / 读失败 / 未启用）之外
 *   没有「自定义颜色」的余地；
 * - **不许只靠颜色**：渲染成 `role="img"` + `aria-label`（读状态词），并挂一行 `Tooltip` 说明；
 *   颜色是第二信号，色觉不同的读者靠这句读；
 * - 组件零状态：`tone` 由调用方按卡的**真实**状态算，组件不读数据、不猜、不缓存上一次。
 *
 * 排布也不归它：放在卡头哪个位置由调用点决定，组件只给一个 `inline-flex; flex: none` 的盒子，
 * 所以它既不会被卡名挤扁，也不会把卡名挤走。
 */

/** 四档，仅此四档。 */
export const CARD_STATUS_LIGHT_TONES = ['ok', 'warn', 'bad', 'muted'] as const

export type CardStatusLightTone = (typeof CARD_STATUS_LIGHT_TONES)[number]

/** 档位 → 状态词的键（组件自己解析；调用方只在要改措辞时覆盖）。 */
const STATE_KEYS: Readonly<Record<CardStatusLightTone, CardStatusLightStateKey>> = Object.freeze({
  ok: 'ui.cardStatus.ok',
  warn: 'ui.cardStatus.warn',
  bad: 'ui.cardStatus.bad',
  muted: 'ui.cardStatus.muted'
})

/** 档位 → 组件自己那句提示的键（颜色由 CSS 按 `data-tone` 决定，只在一处）。 */
const HINT_KEYS: Readonly<Record<CardStatusLightTone, CardStatusLightHintKey>> = Object.freeze({
  ok: 'ui.cardStatus.hint.ok',
  warn: 'ui.cardStatus.hint.warn',
  bad: 'ui.cardStatus.hint.bad',
  muted: 'ui.cardStatus.hint.muted'
})

export type CardStatusLightProps = {
  /** 这张卡**现在**的真实状态；由调用方算，组件不读数据。 */
  tone: CardStatusLightTone
  /**
   * 状态词的**覆盖**键（可选）。不传就用平台默认的 `ui.cardStatus.<tone>`。
   *
   * 只在产品**确实要改措辞**时才传；读屏名不能默认交给调用方——产品词表解析不出平台键，
   * 等于逼每个产品再写四个同义词（同一件事两套话，早晚漂）。
   */
  ariaLabelKey?: string
  /** 覆盖键的解析入口（可选）。与 `ariaLabelKey` 配套；不传就走平台解析。 */
  resolveText?: (key: string) => string
  /**
   * 覆盖**读屏名与 Tooltip 文案**的整句（已解析）。给「一段一条、带原因码」的调用点用：
   * 键表里没有动态参数；不传就仍走 `ui.cardStatus.*`，卡片那条默认文案一个字不改。
   */
  text?: string
  /**
   * 调用点自己的类名，**合并**到根节点（不覆盖组件自己的两个类）。
   *
   * 用途只有一个：卡头里那颗灯与前面 ⓘ 的间距。组件**不自带 margin**——位置归调用点；
   * 不想透传类名时，用 `.卡名行 [data-card-status-light] { margin-left: 6px }` 也一样。
   */
  className?: string
}

export function CardStatusLight({ tone, ariaLabelKey, resolveText, text, className }: CardStatusLightProps): ReactElement {
  const resolveHint = useCardStatusLightHint()
  const resolveState = useCardStatusLightState()
  const hintKey = HINT_KEYS[tone]
  // 读屏名：给了覆盖键就用调用方的解析（它们是一对），否则用平台自己的四档状态词。
  const label = text ?? (ariaLabelKey === undefined ? resolveState(STATE_KEYS[tone]) : (resolveText ?? resolveState)(ariaLabelKey))
  return (
    <Tooltip {...(text === undefined ? { labelKey: hintKey } : { dataText: text })} resolveText={resolveHint}>
      {/*
        可聚焦（`tabIndex=0`）不是为了「能点」——它不可点；是为了键盘读者也能拿到那一行说明。
        语义是 `role="img"`：一颗灯是一张图，不是一个按钮，也不该被读成列表项。
      */}
      <span
        aria-label={label}
        className={className === undefined
          ? `card-status-light card-status-light--${tone}`
          : `card-status-light card-status-light--${tone} ${className}`}
        data-tone={tone}
        /* 调用点的挂点（例如给间距）：`data-tone` 太泛，别的组件也可能有同名属性。 */
        data-card-status-light={tone}
        role="img"
        tabIndex={0}
      >
        {/*
          红档（读失败）那颗波纹：只在 `bad` 时**渲染**，不是渲染四份再靠 CSS 藏起来——
          绿/琥珀的卡里根本不该有这颗粒子。纯装饰，状态由根节点的 `aria-label` 说，
          所以 `aria-hidden`；`prefers-reduced-motion` 下由 CSS 关掉动画。
        */}
        {tone === 'bad' ? <span aria-hidden="true" className="card-status-light__ripple" /> : null}
      </span>
    </Tooltip>
  )
}
