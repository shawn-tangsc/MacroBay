import { derivativesText } from '@capabilities/derivatives/ui'

import type { productText } from '../../shared/i18n/productText'

/**
 * 分析时间轴要的那两枚原因码表随 derivatives 能力包（T1）：
 * 产品页保留自己的分析时间轴文案，从包入口取失败原因码与判定原因码后拼成同一份，
 * 下游组件拿到的形状与搬包之前一字不差（失败码表、triggerStatus.reasons）。
 */
type ProductTimelineText = typeof productText['zh-CN' | 'en-US']['pages']['intelligence']['portal']['analysisTimeline']

export type PackagedAnalysisTimelineText =
  Omit<ProductTimelineText, 'failureReasons' | 'triggerStatus'> & Readonly<{
    failureReasons: Readonly<Record<string, string>>
    triggerStatus: Omit<ProductTimelineText['triggerStatus'], 'reasons'> & Readonly<{
      reasons: Readonly<Record<string, string>>
    }>
  }>

export function withPackagedReasonText(
  timeline: ProductTimelineText,
  language: 'zh-CN' | 'en-US'
): PackagedAnalysisTimelineText {
  const packaged = derivativesText[language]
  return {
    ...timeline,
    failureReasons: packaged.failureReasons,
    triggerStatus: { ...timeline.triggerStatus, reasons: packaged.triggerStatus.reasons }
  } as PackagedAnalysisTimelineText
}
