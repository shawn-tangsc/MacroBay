import type { AgentProcessField, AgentProcessRow } from './agentProcessViewModel'

type AgentProcessDetailProps = {
  row: AgentProcessRow | null
  resolveText: (key: string) => string
  labels: { what: string; got: string; state: string; prompt: string }
}

/**
 * 过程流右侧详情：选中那一步的三行——做了什么 / 拿到什么 / 状态。
 *
 * 三行都是「有就画、没有就整行不出现」：字段缺是**没有这个事实**，不是「无」。
 * 写一句「无」会让读者以为我们查过了。
 */
export default function AgentProcessDetail({
  row,
  resolveText,
  labels
}: AgentProcessDetailProps): React.ReactElement {
  if (row === null) {
    return (
      <div className="agent-process__detail">
        <p className="agent-process__detail-empty">{labels.prompt}</p>
      </div>
    )
  }
  return (
    <div className="agent-process__detail">
      <Section label={labels.what} fields={row.did} resolveText={resolveText} />
      <Section label={labels.got} fields={row.got} resolveText={resolveText} />
      <Section label={labels.state} fields={row.state} resolveText={resolveText} />
    </div>
  )
}

function Section({
  label,
  fields,
  resolveText
}: {
  label: string
  fields: readonly AgentProcessField[]
  resolveText: (key: string) => string
}): React.ReactElement | null {
  if (fields.length === 0) return null
  return (
    <section className="agent-process__detail-section">
      <span className="agent-process__detail-label">{label}</span>
      {fields.map((field, index) => {
        const value = field.valueKey === undefined ? field.value ?? '' : resolveText(field.valueKey)
        if (value === '') return null
        return (
          <div key={`${field.labelKey}-${index}`} className="agent-process__detail-value">
            <span className="agent-process__detail-label">{resolveText(field.labelKey)}：</span>
            {value}
          </div>
        )
      })}
    </section>
  )
}
