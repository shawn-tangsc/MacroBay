import { useMemo } from 'react'

import type { DerivativesUiRuntime } from '@capabilities/derivatives/ui'

import { CardZodiacMark, CardZodiacName } from '../../../pages/intelligence/CardZodiacMark'
import { MiSideDrawer } from '../../../pages/intelligence/MiSideDrawer'
import { SignalDetail } from '../shared/SignalDetail'
import { openIntelligenceSourcesSettings } from '../../../shared/navigation/productShellNavigation'

/**
 * 驾驶舱界面运行时（产品挂载处装配）：文案已在能力包内（`useDerivativesText()`），
 * 这里只注入徽记与抽屉壳这些产品组件。全部必填；能力包不认识这些产品的具体实现。
 */
export function useCockpitUiRuntime(): DerivativesUiRuntime {
  return useMemo<DerivativesUiRuntime>(() => Object.freeze({
    zodiac: Object.freeze({ mark: CardZodiacMark, name: CardZodiacName }),
    sideDrawer: MiSideDrawer,
    signalDetail: SignalDetail,
    openSourcesSettings: openIntelligenceSourcesSettings
  }), [])
}
