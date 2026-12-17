import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  formatProductText,
  productTextKeys,
  resolveProductTextKey,
  type ProductTextLanguage
} from './productTextTable'

/**
 * 产品文案的「点分键 → 句子」解析器——**全产品一处**。
 *
 * 为什么需要它：平台组件（`IconButton` 的 `ariaLabelKey`、`StateView` 的文案）只收**键**，
 * 句子由调用方解析。产品文案是嵌套对象，没有点分路径查找；而把已解析的句子塞进
 * `resolveText={() => sentence}` 等于让键形同虚设——守卫查得到键的形状，查不到它没有意义。
 *
 * 两条钉死的规矩：
 * - 表**从现有中英两套嵌套对象展平而来**，不手写第二张映射表，否则文案会出现第二个出处；
 * - **未知键返回空串，不回退成键名**（同 `ui.state.*`）：回退会把 `analysisDrawer.close`
 *   这种内部代号念给读屏用户听。
 */

export { formatProductText, productTextKeys, resolveProductTextKey, type ProductTextLanguage }

/** 绑定当前壳层语言；组件里直接 `const resolve = useProductTextKey()`。 */
export function useProductTextKey(): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  const language = useShellLanguage()
  return useMemo(
    () => (key: string, params?: Readonly<Record<string, string | number>>) => resolveProductTextKey(language, key, params),
    [language]
  )
}
