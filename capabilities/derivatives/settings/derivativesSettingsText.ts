import type { DerivativesTextRuntime } from '../i18n'

const SOURCES_UI_PREFIX = 'settings.intelligenceSources.'

/**
 * 通用行控件（data-sources 的 `cellRow` / `BusinessCardFrequencyRow`）按旧键空间查文案；
 * 它们的句子现在住在包内 `settings.*` 表里（与原产品表逐字一致），这里只做键前缀改写，
 * 不做兜底句子、不改键名语义。查不到返回空串（与包内码表同一口径）。
 */
export function resolveDerivativesSourcesUiText(
  resolve: DerivativesTextRuntime['resolve']
): (key: string) => string {
  return (key: string): string => {
    const mapped = key.startsWith(SOURCES_UI_PREFIX)
      ? `settings.${key.slice(SOURCES_UI_PREFIX.length)}`
      : key
    return resolve(mapped)
  }
}
