import { tierOf } from '../../../../contracts/newsSentimentTiers'

import type { NewsSentimentText } from './NewsSentimentCard'

/**
 * 档位阈值**不在这里**：它住 `contracts/newsSentimentTiers.ts`，推送判据调的是同一个函数。
 * 这里只把档位翻成读者看得见的词（低 / 中 / 高）——与手机标题、设置页那一行同一套。
 */
/**
 * 缺席（`strength === undefined`）返回 `undefined`：**这一格不存在**。
 *
 * 不许回落成「低」——量级口径换成 GDELT 三字段之后，`strength` 这一位不再由评分写；
 * 把「没这一项」画成最低档，读者看到的是模型给了差评，而事实是这次没问这一问。
 */
export function strengthLabel(text: NewsSentimentText, strength: number | undefined): string | undefined {
  if (typeof strength !== 'number' || !Number.isFinite(strength)) return undefined
  const levels = text.drawer.detail.strengthLevels
  const tier = tierOf(strength)
  if (tier === 'low') return levels.weak
  if (tier === 'high') return levels.strong
  return levels.medium
}

export function NewsSentimentStrength(props: {
  /** 缺席就整块不画：不写 `N/5`、不留空括号、不写「未知强度」。 */
  strength?: number
  text: NewsSentimentText
  compact?: boolean
}): React.ReactElement | null {
  const label = strengthLabel(props.text, props.strength)
  if (props.strength === undefined || label === undefined) return null
  const strength = props.strength
  return (
    <span
      aria-label={`${props.text.drawer.detail.strength} ${strength}/5 · ${label}`}
      className={`mi-news-strength${props.compact ? ' is-compact' : ''}`}
    >
      <em>{props.text.drawer.detail.strength}</em>
      {[1, 2, 3, 4, 5].map((level) => (
        <i className={level <= strength ? 'is-on' : undefined} key={level} aria-hidden="true" />
      ))}
      <small>{label}</small>
    </span>
  )
}
