import { useMemo } from 'react'

import type { DerivativesUiRuntime } from '@capabilities/derivatives/ui'

import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { CardZodiacMark, CardZodiacName } from '../../../pages/intelligence/CardZodiacMark'
import { MiSideDrawer } from '../../../pages/intelligence/MiSideDrawer'
import { SignalDetail } from '../shared/SignalDetail'
import { openIntelligenceSourcesSettings } from '../../../shared/navigation/productShellNavigation'

/**
 * 驾驶舱界面运行时（产品挂载处装配）：文案走产品 `productText`，徽记与抽屉壳注入真实组件。
 * 三样都必填；能力包不认识这些产品的具体实现。
 */
export function useCockpitUiRuntime(): DerivativesUiRuntime {
  const resolveProductKey = useProductTextKey()
  return useMemo<DerivativesUiRuntime>(() => Object.freeze({
    text: (key: string, params?: Readonly<Record<string, string | number>>) => resolveProductKey(key, params),
    zodiac: Object.freeze({ mark: CardZodiacMark, name: CardZodiacName }),
    sideDrawer: MiSideDrawer,
    signalDetail: SignalDetail,
    openSourcesSettings: openIntelligenceSourcesSettings
  }), [resolveProductKey])
}
