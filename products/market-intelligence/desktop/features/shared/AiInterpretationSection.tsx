import {
  AiInterpretationSection as PlatformAiInterpretationSection,
  type AiInterpretationSectionCopy,
  type AiInterpretationSectionViewProps
} from '@platform/ui/components/ai-interpretation'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { productText } from '../../shared/i18n/productText'

/**
 * 「AI 解读」小节 —— **产品侧适配层**。
 *
 * 实现与样式已搬进 `platform/ui/components/ai-interpretation`；这里只做一件产品的事：
 * 把当前语言的产品文案（`productText[language].mi.aiInterpretation`）当作 `copy` 交给平台件。
 * 这样平台件不 import 产品词表，调用方与能力包的槽位契约一个字都不用改。
 */
export type { AiInterpretationState } from '@platform/ui/components/ai-interpretation'
export type AiInterpretationSectionProps = AiInterpretationSectionViewProps

export function AiInterpretationSection(props: AiInterpretationSectionProps): React.ReactElement | null {
  const language = useShellLanguage()
  const copy: AiInterpretationSectionCopy = productText[language].mi.aiInterpretation
  return <PlatformAiInterpretationSection {...props} copy={copy} />
}
