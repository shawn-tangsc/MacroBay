import type { ReactElement } from 'react'

import { ErrorBoundary } from '@platform/ui/components/error-boundary'
import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { RoosterAnalysisPage } from './RoosterAnalysisPage'
import './roosterAnalysis.css'
import './roosterDesign.css'

/** 酉鸡 · 完整分析（隐藏页，路由级）：首页十二生肖殿酉鸡头像/节点打开；往期定调是页内视图。 */
export default function RoosterAnalysisPageRoute(): ReactElement {
  const resolveText = useProductTextKey()
  const active = usePageActive()
  return (
    <ErrorBoundary scope="rooster-analysis-page">
      <RoosterAnalysisPage resolveText={resolveText} active={active} />
    </ErrorBoundary>
  )
}
