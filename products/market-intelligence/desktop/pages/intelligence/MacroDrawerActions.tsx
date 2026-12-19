import type { ReactElement } from 'react'

import { MacroDrawerActions as PackageMacroDrawerActions } from '@capabilities/macro-research/ui'
import {
  pushManualMacroConclusion,
  readManualMacroState,
  startManualMacroRead
} from '../../shared/ipc/manualMacroClient'

/**
 * 产品接线壳（W3 第⑥层 `macro-research`）：组件本体在 `capabilities/macro-research/ui/macro-indicator/`，
 * IPC 客户端留产品，这里把三个方法注入给包内组件；消费方（MacroIndicatorDrawer）签名不变。
 */
export function MacroDrawerActions({ locale }: Readonly<{ locale: 'zh-CN' | 'en-US' }>): ReactElement {
  return <PackageMacroDrawerActions
    locale={locale}
    readManualMacroState={readManualMacroState}
    startManualMacroRead={startManualMacroRead}
    pushManualMacroConclusion={pushManualMacroConclusion} />
}
