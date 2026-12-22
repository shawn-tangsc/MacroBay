import { useCallback, useMemo } from 'react'

import { Button } from 'antd'
import { Info } from 'lucide-react'

import { IconButton } from '../icon-button'
import { LoadingState } from '../loading'
import { Popover } from '../popover'
import { fillLabelParams } from '../textKeyParams'
import { useShellTimeFormat } from '../../time/useShellTimeFormat'
import { AI_INTERPRETATION_INFO_ARIA_KEY, useAiInterpretationText } from './aiInterpretationText'
import './aiInterpretation.css'

/**
 * 「AI 解读」小节：**跨能力详情共用一份**。
 *
 * 结构（界面设计定稿）：标题 + 常驻 ⓘ → 元信息一行 → 正文 / 状态。五态：
 * - `idle`：**整节不渲染**（不留标题占位）；
 * - `pending`：标题 + ⓘ + `LoadingState`(inline, sm) + 「正在生成」；
 * - `failed`：标题 + ⓘ + 一句原因 + `.text-action`「再试一次」（`canRetry` 为假时不给按钮）；
 * - `notice`：非失败、无动作的结局（已跳过 / 事件已过时效）：状态词 + 原因句，不给按钮；
 * - `ready`：标题 + ⓘ + 可见元信息（生成时刻 + 「N 条证据」，N = `evidenceRefCount`）+ 正文；
 *   运行 id / 快照 / 事实条数 / 时点 / 覆盖域进审计折叠。
 *
 * 三条硬规矩：
 * - 只要节存在，就必须有标题 + 至少一态内容；**空节不画**；
 * - 元信息那行**只 `evidenceRefCount`**，`factCount` 只在审计折叠里（两者不是一个数，不许互换）；
 * - 展示件：不接 IPC、不读客户端；触发与读取由宿主传状态进来。
 *
 * 平台件不拥有领域措辞：标题、说明、状态词、审计标签都由调用方通过 `copy` 注入（语言绑定在
 * 调用方）。唯一归组件自己的是那枚常驻 ⓘ 的读屏名，走组件自带词表。
 */
export type AiInterpretationState = 'idle' | 'pending' | 'failed' | 'notice' | 'ready'

/** 调用方注入的可见文案（已按当前语言解析好）。 */
export type AiInterpretationSectionCopy = Readonly<{
  title: string
  info: string
  generating: string
  readResult: string
  retry: string
  meta: string
  audit: Readonly<{
    summary: string
    asOf: string
    dataCutoff: string
    factCount: string
    evidenceRefCount: string
    domains: string
    runId: string
    snapshotHash: string
  }>
}>

/**
 * 按 `state` 收窄的判别联合：`ready` 必须带 meta，`failed` 必须带 failure——
 * 否则「成功但没有元信息」「失败但没有原因」这两种空节在类型上就造不出来。
 */
export type AiInterpretationSectionViewProps =
  | Readonly<{ state: 'idle' }>
  | Readonly<{
    state: 'pending'
    /** 提交后长时间没收敛时，读者可以自己催一次读（不是排新分析）。 */
    onReadResult?: () => void
  }>
  | Readonly<{
    state: 'failed'
    failure: Readonly<{ sentence: string; canRetry: boolean }>
    onRetry?: () => void
  }>
  | Readonly<{
    /** 非失败、无动作的结局（如已跳过 / 事件已过时效）：状态词 + 原因句。 */
    state: 'notice'
    status: string
    sentence: string
  }>
  | Readonly<{
    state: 'ready'
    meta: Readonly<{ generatedAt: string; evidenceRefCount: number }>
    audit?: Readonly<{
      asOf: string
      dataCutoff: string
      domains: readonly string[]
      factCount: number
      runId?: string
      snapshotHash?: string
    }>
    paragraphs: readonly string[]
  }>

export type AiInterpretationSectionProps = AiInterpretationSectionViewProps & Readonly<{
  /** 调用方的可见文案。 */
  copy: AiInterpretationSectionCopy
}>

export function AiInterpretationSection(props: AiInterpretationSectionProps): React.ReactElement | null {
  const { copy } = props
  const formatTime = useShellTimeFormat()
  const infoLabel = useAiInterpretationText()
  const resolveInfoText = useCallback((_key: string) => infoLabel(), [infoLabel])

  const metaLine = useMemo(() => {
    if (props.state !== 'ready') return undefined
    return fillLabelParams(copy.meta, {
      time: formatTime(props.meta.generatedAt, 'minute'),
      count: String(props.meta.evidenceRefCount)
    })
  }, [copy.meta, formatTime, props])

  if (props.state === 'idle') return null

  return <section className="ai-interpretation" data-ai-interpretation data-state={props.state}>
    <div className="ai-interpretation__head">
      <h3 className="ai-interpretation__title">{copy.title}</h3>
      {/* 常驻：成功、失败、提交中三态都在（它解释“这节是什么”，不是“这次结果如何”）；
          说明只进浮层，正文一个字不加。标题行内同一行只许这一颗。 */}
      <Popover
        content={<span>{copy.info}</span>}
        trigger={(triggerProps) => (
          <IconButton
            {...triggerProps}
            ariaLabelKey={AI_INTERPRETATION_INFO_ARIA_KEY}
            icon={Info}
            resolveText={resolveInfoText}
            size="sm"
            variant="plain" />
        )} />
    </div>

    {props.state === 'pending' ? <div className="ai-interpretation__pending">
      <LoadingState label={copy.generating} layout="inline" size="sm" />
      {props.onReadResult === undefined
        ? null
        : <Button className="text-action" onClick={props.onReadResult} size="small" type="text">{copy.readResult}</Button>}
    </div> : null}

    {props.state === 'failed' ? (
      <p className="ai-interpretation__failure" role="status">
        <span>{props.failure.sentence}</span>
        {props.failure.canRetry && props.onRetry !== undefined
          ? <Button className="text-action" onClick={props.onRetry} size="small" type="text">{copy.retry}</Button>
          : null}
      </p>
    ) : null}

    {props.state === 'notice' ? (
      <p className="ai-interpretation__notice" data-ai-interpretation-notice role="status">
        <span className="ai-interpretation__notice-status">{props.status}</span>
        <span>{props.sentence}</span>
      </p>
    ) : null}

    {props.state === 'ready' ? <>
      <p className="ai-interpretation__meta" data-ai-interpretation-meta>{metaLine}</p>
      <div className="ai-interpretation__body">
        {props.paragraphs.map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 12)}`}>{paragraph}</p>)}
      </div>
      {props.audit === undefined ? null : <details className="ai-interpretation__audit">
        <summary>{copy.audit.summary}</summary>
        <dl>
          <div><dt>{copy.audit.asOf}</dt><dd>{formatTime(props.audit.asOf, 'second')}</dd></div>
          <div><dt>{copy.audit.dataCutoff}</dt><dd>{formatTime(props.audit.dataCutoff, 'second')}</dd></div>
          <div><dt>{copy.audit.factCount}</dt><dd>{props.audit.factCount}</dd></div>
          <div><dt>{copy.audit.evidenceRefCount}</dt><dd>{props.meta.evidenceRefCount}</dd></div>
          <div><dt>{copy.audit.domains}</dt><dd>{props.audit.domains.join(' · ')}</dd></div>
          {props.audit.runId === undefined ? null : <div><dt>{copy.audit.runId}</dt><dd>{props.audit.runId}</dd></div>}
          {props.audit.snapshotHash === undefined ? null : <div><dt>{copy.audit.snapshotHash}</dt><dd>{props.audit.snapshotHash}</dd></div>}
        </dl>
      </details>}
    </> : null}
  </section>
}
