import type { NewsSentimentText } from './NewsSentimentCard'

/**
 * 强度条里的「低 / 中 / 高」已随三档口径退役（用户 2026-12-13）：只画 `N/5` 那五个点，
 * 不再把分数翻成档位词。缺席（`strength === undefined`）整块不画——不写 0、不写「未知」。
 */
export function NewsSentimentStrength(props: {
  /** 缺席就整块不画：不写 `N/5`、不留空括号、不写「未知强度」。 */
  strength?: number
  text: NewsSentimentText
  compact?: boolean
}): React.ReactElement | null {
  if (props.strength === undefined || !Number.isFinite(props.strength)) return null
  const strength = props.strength
  return (
    <span
      aria-label={`${props.text.drawer.detail.strength} ${strength}/5`}
      className={`mi-news-strength${props.compact ? ' is-compact' : ''}`}
    >
      <em>{props.text.drawer.detail.strength}</em>
      {[1, 2, 3, 4, 5].map((level) => (
        <i className={level <= strength ? 'is-on' : undefined} key={level} aria-hidden="true" />
      ))}
    </span>
  )
}
