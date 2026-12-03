import type { AgentProcessField, AgentProcessRow } from './agentProcessViewModel'
import type { AgentProcessApprovalState } from './agentProcessTimeline'

type ApprovalText = {
  waiting: string
  approved: string
  denied: string
  timedOut: string
  who: string
  byReader: string
  byChannel: string
  bySessionStop: string
  byRuntimeDispose: string
  waited: (duration: string) => string
  waitedMs: (count: number) => string
  waitedSeconds: (count: number) => string
  waitedMinutes: (count: number) => string
  separator: string
}

type AgentProcessDetailProps = {
  row: AgentProcessRow | null
  approval: AgentProcessApprovalState | null
  callWithoutResult: boolean
  resolveText: (key: string) => string
  labels: { what: string; got: string; state: string; prompt: string }
  approvalText: ApprovalText
  callWithoutResultText: string
}

/**
 * 过程流右侧详情：选中那一步的三行——做了什么 / 拿到什么 / 状态。
 *
 * 三行都是「有就画、没有就整行不出现」：字段缺是**没有这个事实**，不是「无」。
 * 审批与「有调用无结果」两条是**推导出来的状态**，所以单独一句写在状态区，不塞进 payload 字段里。
 */
export default function AgentProcessDetail({
  row,
  approval,
  callWithoutResult,
  resolveText,
  labels,
  approvalText,
  callWithoutResultText
}: AgentProcessDetailProps): React.ReactElement {
  if (row === null) {
    return (
      <div className="agent-process__detail">
        <p className="agent-process__detail-empty">{labels.prompt}</p>
      </div>
    )
  }
  const approvalFields = describeApproval(approval, approvalText)
  return (
    <div className="agent-process__detail">
      <Section label={labels.what} fields={row.did} resolveText={resolveText} separator={approvalText.separator} />
      <Section label={labels.got} fields={row.got} resolveText={resolveText} separator={approvalText.separator} />
      <Section
        label={labels.state}
        fields={[...row.state, ...approvalFields]}
        resolveText={resolveText}
        separator={approvalText.separator}
        extra={callWithoutResult ? [callWithoutResultText] : []}
      />
    </div>
  )
}

/**
 * 审批四态：等待你确认 / 已批准 / 已拒绝 / 超时未处理。
 * 「谁裁决的」与「等了多久」只在拿得到的时候写——`timeout` 那格**不许**写成「你拒绝了」。
 */
function describeApproval(
  approval: AgentProcessApprovalState | null,
  text: ApprovalText
): AgentProcessField[] {
  if (approval === null) return []
  if (approval.kind === 'waiting') return [{ labelKey: 'processFlow.fields.approval', value: text.waiting }]
  const decisionText = approval.decidedBy === 'timeout'
    ? text.timedOut
    : approval.decision === 'allow'
      ? text.approved
      : text.denied
  const who = approval.decidedBy === 'user'
    ? text.byReader
    : approval.decidedBy === 'channel'
      ? text.byChannel
      : approval.decidedBy === 'session-stop'
        ? text.bySessionStop
        : approval.decidedBy === 'runtime-dispose'
          ? text.byRuntimeDispose
          : null
  const fields: AgentProcessField[] = [{ labelKey: 'processFlow.fields.approval', value: decisionText }]
  if (who !== null) fields.push({ labelKey: 'processFlow.approval.who', value: who })
  if (approval.waitedMs !== null) {
    fields.push({ labelKey: 'processFlow.approval.waited', value: formatWaited(approval.waitedMs, text) })
  }
  return fields
}

/** 时长单位是可见文案：走调用点给的模板，组件里不写 'ms' / 's' / 'min'。 */
function formatWaited(ms: number, text: ApprovalText): string {
  if (ms < 1000) return text.waitedMs(ms)
  if (ms < 60_000) return text.waitedSeconds(Math.round(ms / 1000))
  return text.waitedMinutes(Math.round(ms / 60_000))
}

function Section({
  label,
  fields,
  resolveText,
  extra = [],
  separator
}: {
  label: string
  fields: readonly AgentProcessField[]
  resolveText: (key: string) => string
  extra?: readonly string[]
  separator: string
}): React.ReactElement | null {
  if (fields.length === 0 && extra.length === 0) return null
  return (
    <section className="agent-process__detail-section">
      <span className="agent-process__detail-label">{label}</span>
      {fields.map((field, index) => {
        const value = field.valueKey === undefined ? field.value ?? '' : resolveText(field.valueKey)
        if (value === '') return null
        return (
          <div key={`${field.labelKey}-${index}`} className="agent-process__detail-value">
            <span className="agent-process__detail-label">
              {resolveText(field.labelKey)}
              {separator}
            </span>
            {value}
          </div>
        )
      })}
      {extra.map((sentence) => (
        <div key={sentence} className="agent-process__detail-value agent-process__row-warning">
          {sentence}
        </div>
      ))}
    </section>
  )
}
