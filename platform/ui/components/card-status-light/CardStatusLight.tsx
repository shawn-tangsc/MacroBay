import type { ReactElement } from 'react'

import { Tooltip } from '../tooltip'
import { useCardStatusLightHint, type CardStatusLightHintKey } from './cardStatusLightText'

import './cardStatusLight.css'

/**
 * 卡片标题行末尾那颗**状态灯**（用户 2026-12-13：「绿点放大点，放在整个标题的最后，作为警告灯，
 * 每个模块卡牌的名字后面都要加上这个警告灯」）。
 *
 * 它不是 `StatusPill`：药丸是「一行状态字 + 辅助圆点」，灯是卡头里**只有 8px 的一颗**，
 * 不带字、不占行。两者的语气也不同——药丸说的是「这条记录是什么状态」，灯说的是「这张卡现在能不能信」。
 *
 * 三条写进结构与类型、不靠评审：
 * - `tone` 是四个字面量的联合，第五档编译不过：卡的四态（正常 / 旧数据 / 读失败 / 未启用）之外
 *   没有「自定义颜色」的余地；
 * - **不许只靠颜色**：渲染成 `role="img"` + `aria-label`（读状态词），并挂一行 `Tooltip` 说明；
 *   颜色是第二信号，色觉不同的读者靠这句读；
 * - 组件零状态：`tone` 由调用方按卡的**真实**状态算，组件不读数据、不猜、不缓存上一次。
 *
 * 排布也不归它：调用点把它放在卡名行最后（卡名 → ⓘ 4px → 灯 6px），组件只给一个 `inline-flex;
 * flex: none` 的盒子，所以它既不会被卡名挤扁，也不会把卡名挤走。
 */

/** 四档，仅此四档。 */
export const CARD_STATUS_LIGHT_TONES = ['ok', 'warn', 'bad', 'muted'] as const

export type CardStatusLightTone = (typeof CARD_STATUS_LIGHT_TONES)[number]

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
  /** 状态词的 i18n 键（必填）：读屏先读到它，颜色只是第二信号。 */
  ariaLabelKey: string
  /** 文案解析入口，由调用方注入（壳层传 `t` 的包装，测试传键回显）。 */
  resolveText: (key: string) => string
}

export function CardStatusLight({ tone, ariaLabelKey, resolveText }: CardStatusLightProps): ReactElement {
  const resolveHint = useCardStatusLightHint()
  const hintKey = HINT_KEYS[tone]
  return (
    <Tooltip labelKey={hintKey} resolveText={resolveHint}>
      {/*
        可聚焦（`tabIndex=0`）不是为了「能点」——它不可点；是为了键盘读者也能拿到那一行说明。
        语义是 `role="img"`：一颗灯是一张图，不是一个按钮，也不该被读成列表项。
      */}
      <span
        aria-label={resolveText(ariaLabelKey)}
        className={`card-status-light card-status-light--${tone}`}
        data-tone={tone}
        role="img"
        tabIndex={0}
      />
    </Tooltip>
  )
}
