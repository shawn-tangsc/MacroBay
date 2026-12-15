import { useState } from 'react'
import { Button } from 'antd'
import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { useProductTextKey } from '../../shared/i18n/productTextKey'

import { analysisFailureReasonOf } from '../../../contracts/analysisFailureReasons'
import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineClient'
import type {
  AnalysisRunRawOutputRead, AnalysisRunSessionRead
} from '../../shared/ipc/marketAnalysisFailureClient'
import { AnalysisRunSessionEntry, type AnalysisRunSessionEntryText } from './AnalysisRunSessionEntry'

/**
 * 失败详情（用户 2026-11-30）：读者点开一条失败行，要能回答三件事——
 * 为什么失败（具名原因）、这次问了什么答了什么（打开会话）、模型到底回了什么（原始输出）。
 *
 * 三条边界：
 * 1. **原因是分档的**，不是一个泛码：段落级写错说清是哪一块、要求哪些键；顶层键写错列出缺了哪些；
 *    规则码原样给；旧版本没有记录就说「没有记录」——不留空白行。
 * 2. **原始输出默认收起**，展开才读：那是模型全文，打开抽屉就加载等于每次点失败行都读一遍大文本。
 * 3. **会话入口与成功行同一个回调**：不在这里另写跳转，能不能打开只认那一处。
 */
export type AnalysisFailurePanelText = Readonly<{
  title: string
  /** 段落名的读者写法；查不到可回落成键名（至少不是空白）。 */
  sections: Readonly<Record<string, string>>
  shapeSection: string
  shapeSectionNoKeys: string
  shapeTopLevel: string
  missing: string
  extra: string
  code: string
  notRecorded: string
  /** 已知事实码的句子（限流、超时、连接失败…）；不在表里的走 `code`。 */
  details: Readonly<Record<string, string>>
  /** 盘口五问：哪一问 + 什么原因，拼成一句人话。 */
  dialogue: Readonly<{
    template: string
    unknownQuestion: string
    unknownReason: string
    questions: Readonly<Record<string, string>>
    reasons: Readonly<Record<string, string>>
  }>
  sessionEntry: AnalysisRunSessionEntryText
  rawOutput: Readonly<{
    title: string
    loading: string
    empty: string
    absent: string
    corrupt: string
    withheld: string
    truncated: string
    redacted: string
    call: string
    unreadable: string
    retry: string
  }>
}>

function fill(template: string, params: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => params[key] ?? match)
}

/** 具名原因那一行：四种档位各有说法，查不到就退回事实码本身。 */
export function analysisFailureReasonSentence(text: AnalysisFailurePanelText, failureDetailCode: string | undefined): string {
  const reason = analysisFailureReasonOf(failureDetailCode)
  if (reason.kind === 'not-recorded') return text.notRecorded
  if (reason.kind === 'dialogue') {
    return fill(text.dialogue.template, {
      question: text.dialogue.questions[reason.question] ?? text.dialogue.unknownQuestion,
      reason: text.dialogue.reasons[reason.reason] ?? text.dialogue.unknownReason
    })
  }
  if (reason.kind === 'shape-section') {
    const section = text.sections[reason.section] ?? reason.section
    return reason.requiredKeys.length === 0
      ? fill(text.shapeSectionNoKeys, { section })
      : fill(text.shapeSection, { section, keys: reason.requiredKeys.join('、') })
  }
  if (reason.kind === 'shape-top-level') {
    // 顶层缺键也是「哪一块」：用与段落名同一份 `sections` 翻成人话，别把 knownFacts 这种键名印给读者。
    const nameOf = (key: string): string => text.sections[key] ?? key
    const parts = [
      ...(reason.missing.length === 0 ? [] : [fill(text.missing, { keys: reason.missing.map(nameOf).join('、') })]),
      ...(reason.extra.length === 0 ? [] : [fill(text.extra, { keys: reason.extra.map(nameOf).join('、') })])
    ]
    return fill(text.shapeTopLevel, { details: parts.join('；') })
  }
  return text.details[reason.code] ?? fill(text.code, { code: reason.code })
}

export function AnalysisFailurePanel(props: Readonly<{
  run: MarketAnalysisTimelineDetail['run']
  text: AnalysisFailurePanelText
  loadSession: () => Promise<AnalysisRunSessionRead>
  loadRawOutput: () => Promise<AnalysisRunRawOutputRead>
  onOpenSession?: (sessionId: string) => void
}>): React.ReactElement {
  const { text } = props
  // 折叠组要一个真解析器：传零参桩会吃掉键（守卫 `textResolverGuard`），标题走 `titleText`、
  // 组内文案全在 `text.rawOutput` 里，所以这个解析器只服务组自身的可访问名。
  const resolveProductText = useProductTextKey()
  const [raw, setRaw] = useState<AnalysisRunRawOutputRead | 'idle' | 'loading'>('idle')
  const requestRaw = (): void => {
    // 已经读到过就不再读；只有「还没读过」或「读失败过」允许重来。
    if (raw === 'loading' || (raw !== 'idle' && raw.state !== 'unavailable')) return
    setRaw('loading')
    void props.loadRawOutput().then(setRaw, () => setRaw({ state: 'unavailable' }))
  }
  const reason = analysisFailureReasonSentence(text, props.run.failureDetailCode)
  return <section className="mi-analysis-failure" aria-label={text.title}>
    <p className="mi-analysis-failure__reason" data-failure-detail={props.run.failureDetailCode ?? ''}>{reason}</p>
    <AnalysisRunSessionEntry
      loadSession={props.loadSession}
      runId={props.run.id}
      text={text.sessionEntry}
      {...(props.onOpenSession === undefined ? {} : { onOpenSession: props.onOpenSession })}
    />
    <CollapsibleGroup
      onOpenChange={open => { if (open) requestRaw() }}
      resolveText={resolveProductText}
      titleText={text.rawOutput.title}
    >
      {raw === 'loading' ? <p role="status">{text.rawOutput.loading}</p>
        : raw === 'idle' ? null
          : raw.state === 'unavailable' ? <>
            {/* 读不到原始输出是**整块**的事实，走平台 InlineNotice；手写带 alert 角色的
                裸段落会被 bannerGuard 拦（2026-12-01 全量红）：告警要用组件，不许手写段落。 */}
            <InlineNotice resolveText={resolveProductText} tone="caution">{text.rawOutput.unreadable}</InlineNotice>
            <Button onClick={requestRaw}>{text.rawOutput.retry}</Button>
          </>
            : raw.calls.length === 0 ? <p>{text.rawOutput.empty}</p>
              : <ol className="mi-analysis-failure__calls">{raw.calls.map(call => <li key={call.callIndex}>
                <small>{fill(text.rawOutput.call, { n: String(call.callIndex) })}</small>
                {call.state === 'available' && call.text !== null
                  ? <>
                    {call.redacted ? <p className="mi-analysis-failure__redacted">{text.rawOutput.redacted}</p> : null}
                    {call.truncated ? <p className="mi-analysis-failure__truncated">{fill(text.rawOutput.truncated, { count: String(call.text.length) })}</p> : null}
                    <pre className="mi-analysis-failure__raw">{call.text}</pre>
                  </>
                  : <p>{call.state === 'absent' ? text.rawOutput.absent : call.state === 'corrupt' ? text.rawOutput.corrupt : text.rawOutput.withheld}</p>}
              </li>)}</ol>}
    </CollapsibleGroup>
  </section>
}
