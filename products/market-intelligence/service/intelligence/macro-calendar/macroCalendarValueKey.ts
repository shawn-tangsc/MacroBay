/**
 * 「值身份」键的纯规则：`countryCode|metricKey|periodKey`。
 *
 * 单独成文件，是为了让**渲染层**也能用这条判据，而不把 `node:fs` 带进打包结果。
 * 2026-12-01 真机起不来，根因就是这个：`MarketValueRows.tsx` 为了拿 `calendarValueKey`
 * import 了 `macroCalendarManualValues`，那条链一路走到 `macroCalendarValueOverrideStore`，
 * 而 store 顶部有 `@platform/storage/jsonFileStorage`（读写文件）——渲染层 bundle 里没有 `node:fs`，
 * 构建直接失败在 `"readFile" is not exported by "__vite-browser-external"`。
 *
 * 规则本身与存储无关，所以放在这里：store 与界面共用同一份判据（不许各写一套），
 * 但谁也不需要为了它去 import 一个会读文件的模块。
 */
export const macroCalendarValueOverridePolicy = Object.freeze({
  maximumOverrides: 5000,
  /** One segment of the value key: non-empty, no separator, bounded. */
  segmentMaxLength: 64,
  displayValueMaxLength: 32,
  /** Signs, decimals, digits, thousands separators and the magnitude suffixes a source may print. */
  allowedDisplayValue: /^[+\-.0-9 %KMB,]+$/,
  canonicalUtcPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

/** `country|metric|period`: exactly three non-empty, separator-free, bounded segments. */
export function isCalendarValueKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const parts = value.split('|')
  return parts.length === 3 && parts.every((part) => part.length > 0 &&
    part.length <= macroCalendarValueOverridePolicy.segmentMaxLength && part.trim() === part)
}
