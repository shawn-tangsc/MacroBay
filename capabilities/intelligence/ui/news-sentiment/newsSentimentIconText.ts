import type { NewsSentimentTextResolver } from './runtime'

/**
 * The only keys the platform components may ask this feature for. `IconButton` keeps
 * `ariaLabelKey` and `ContextMenu` keeps `labelKey` as open strings because each call site names a
 * different control, so the closed set lives here: a key with no entry in the table is a compile
 * error, not a runtime surprise.
 */
export const NEWS_SENTIMENT_ICON_KEYS = [
  'news.sentiment.refresh'
] as const

export type NewsSentimentIconKey = (typeof NEWS_SENTIMENT_ICON_KEYS)[number]

/** 图标键 → 产品文案的完整点分键；改文案键时只改这一张映射。 */
const ICON_TEXT_KEYS: Record<NewsSentimentIconKey, string> = {
  'news.sentiment.refresh': 'pages.intelligence.portal.newsSentiment.refresh'
}

/**
 * Resolves a key to its label. An unknown key resolves to an empty string rather than to the key
 * itself: reading `news.sentiment.settings` to a user is worse than not rendering the trigger.
 * Callers that must have a label ask `hasIconText` first so the trigger is hidden instead of
 * announced with an internal code.
 */
export function createIconTextResolver(text: NewsSentimentTextResolver): (key: string) => string {
  return (key: string): string => {
    const textKey = (ICON_TEXT_KEYS as Record<string, string | undefined>)[key]
    return textKey === undefined ? '' : text(textKey)
  }
}

export function hasIconText(text: NewsSentimentTextResolver, key: NewsSentimentIconKey): boolean {
  return createIconTextResolver(text)(key).length > 0
}
