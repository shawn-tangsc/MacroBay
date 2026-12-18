import { useMemo } from 'react'

import type { DerivativesUiRuntime } from '@capabilities/derivatives/ui'

import { openIntelligenceSourcesSettings } from '../../../shared/navigation/productShellNavigation'

/**
 * 驾驶舱界面运行时（产品挂载处装配）：文案已在能力包内（`useDerivativesText()`），
 * 徽记、抽屉壳与展开读数块已直接 import 平台件，这里只注入导航。全部必填；能力包不认识产品的具体实现。
 */
export function useCockpitUiRuntime(): DerivativesUiRuntime {
  return useMemo<DerivativesUiRuntime>(() => Object.freeze({
    openSourcesSettings: openIntelligenceSourcesSettings
  }), [])
}
