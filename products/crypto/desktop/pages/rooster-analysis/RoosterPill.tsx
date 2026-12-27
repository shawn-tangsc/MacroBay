import type { ReactElement } from 'react'

/**
 * 酉鸡内容区非交互状态标签：按用户设计稿 `.pill`（彩色字 + 圆点 + 彩边）。
 *
 * 组件表达不了登记：平台 `StatusPill` 固定 11px、字用正文色、圆点按档位变形，换过去会
 * 变成中性字与不同圆点，和用户 12-27 设计稿的彩色字药丸不同；这里保留设计 `.pill`。
 * 文字始终在（不只靠颜色）、不可聚焦、无动画；状态词仍走 i18n 键。
 */
export type RoosterPillTone = 'ok' | 'bad' | 'warn' | 'info' | 'muted' | 'vio'

export function RoosterPill({ tone, labelKey, resolveText }: Readonly<{
  tone: RoosterPillTone
  labelKey: string
  resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => string
}>): ReactElement {
  return (
    <span className={`pill ${tone}`}>
      <i aria-hidden="true" />
      {resolveText(labelKey)}
    </span>
  )
}
