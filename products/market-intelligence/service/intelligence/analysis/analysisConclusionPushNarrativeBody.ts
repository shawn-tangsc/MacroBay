/**
 * 推送正文的四段版（实现已迁入平台 `platform/ai/analysis-run/run/conclusionPushNarrativeBody`）。
 * 本文件是产品侧绑定壳：把能力可读名词表与市场状态的触发句注入平台实现。
 */
import {
  composeNarrativePushBody as platformComposeNarrativePushBody,
  composePlanLines as platformComposePlanLines,
  type NarrativePushInput
} from '@platform/ai/analysis-run/run/conclusionPushNarrativeBody'
import {
  conclusionPushReadableNames,
  conclusionPushTriggerLineOf
} from './analysisConclusionPushTriggerCopy'

export type { NarrativePushInput }

export function composeNarrativePushBody(input: Readonly<{
  language: 'zh-CN' | 'en-US'
  /** 方向词（已按语言本地化）；保留入参兼容，正文不再印方向。 */
  term: string
}> & NarrativePushInput): string | undefined {
  return platformComposeNarrativePushBody({
    ...input,
    readableNames: conclusionPushReadableNames,
    triggerLineOf: conclusionPushTriggerLineOf
  })
}

export function composePlanLines(
  sessionPlan: Readonly<{ avoid: string; suggested: string }> | undefined,
  language: 'zh-CN' | 'en-US'
): readonly string[] {
  return platformComposePlanLines(sessionPlan, language)
}
