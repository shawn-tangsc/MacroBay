import type { DerivativesUiRuntime } from '@capabilities/derivatives/ui'

import { CardZodiacMark, CardZodiacName } from '../../../pages/intelligence/CardZodiacMark'
import { MiSideDrawer } from '../../../pages/intelligence/MiSideDrawer'
import { SignalDetail } from '../shared/SignalDetail'
import { openIntelligenceSourcesSettings } from '../../../shared/navigation/productShellNavigation'

/**
 * 驾驶舱用例的**产品侧端口装配**（不是桩）：文案走包内真码表（`useDerivativesText()`），
 * 徽记与抽屉壳走真组件。
 *
 * 包内组件只认 `DerivativesUiRuntime`；这个文件是产品这一侧唯一的装配点，用例与看板挂载共用
 * 同一套填法，避免「用例传的解析器和真机不一样」这种假绿。
 */
export function cockpitTestUi(): DerivativesUiRuntime {
  return Object.freeze({
    zodiac: Object.freeze({ mark: CardZodiacMark, name: CardZodiacName }),
    sideDrawer: MiSideDrawer,
    signalDetail: SignalDetail,
    openSourcesSettings: openIntelligenceSourcesSettings
  })
}
