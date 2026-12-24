import type { ReactElement } from 'react'

import type { OxHallDetailField, OxHallDetailView } from './oxHallDetailModel'
import './oxHallDetail.css'

/** 丑牛任务详情内容区：骨架（头像/标题/状态/关闭）归殿，这里只画内容。 */
export function OxHallDetailContent(props: Readonly<{
  view: OxHallDetailView
  resolveText: (key: string, params?: Record<string, string | number>) => string
}>): ReactElement {
  const { view, resolveText } = props
  return (
    <div className="ox-hall-detail" data-ox-detail={view.kind}>
      {view.conclusion === undefined ? null : <p className="ox-hall-detail__conclusion">{view.conclusion}</p>}
      {view.note === undefined ? null : <p className="ox-hall-detail__note">{view.note}</p>}
      {view.fields.length === 0 ? null : (
        <dl className="ox-hall-detail__fields">
          {view.fields.map((field) => <FieldRow key={field.key} field={field} resolveText={resolveText} />)}
        </dl>
      )}
      {view.paragraphs === undefined ? null : (
        <div className="ox-hall-detail__paragraphs">
          {view.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        </div>
      )}
    </div>
  )
}

function FieldRow(props: Readonly<{
  field: OxHallDetailField
  resolveText: (key: string, params?: Record<string, string | number>) => string
}>): ReactElement {
  const { field, resolveText } = props
  const value = field.valueKey !== undefined ? resolveText(field.valueKey) : (field.valueText ?? '')
  return (
    <div>
      <dt>{resolveText(field.labelKey)}</dt>
      <dd>{value}</dd>
    </div>
  )
}
