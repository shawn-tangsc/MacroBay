/**
 * 壳层殿的**默认详情渲染**（B2b，§9.8）：只基于通用字段——声明的字段与标签键、状态、时刻、
 * `payload` 的字段值；不认识任何业务详情类型。业务详情由产品/能力通过 `registerHallDetailContent`
 * 覆盖（overrides 永远优先）。
 *
 * 缺省注册：容器拿到投影后按名册里的每个 agentId 注册一次默认渲染（kind 取所属主代理人，
 * 小弟的行由 `leadOf` 映射到主代理人的 kind）。
 */
import type { ReactElement } from 'react'

import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { registerHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import type { HallDeclarations, HallRoster } from './roster'
import { actorTitleOf } from './roster'
import { fillHallParams, statusWordOf, type HallCopy } from './text'
import { latestWorkLogItemOf } from './latest'
import { formatTokenCount, tokenTotal } from './usage'

type DetailContext = Readonly<{
  roster: HallRoster
  declarations: HallDeclarations
  language: AppLanguage
  copy: HallCopy
  resolveText: (key: string, params?: Record<string, string | number>) => string
}>

let context: DetailContext | undefined

export function setDetailDefaultsContext(next: DetailContext | undefined): void {
  context = next
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function GenericDetailFields(props: Readonly<{ detail: WorkLogDetail }>): ReactElement | null {
  const { detail } = props
  const ctx = context
  if (ctx === undefined) return null
  const item = latestWorkLogItemOf(detail.items)
  if (item === undefined) return null
  const declaration = ctx.declarations.find((entry) => entry.actorKey === item.actorKey)
  const resolveKey = (key: string): string => {
    let text = ''
    try {
      text = ctx.resolveText(key)
    } catch {
      text = ''
    }
    return text === key ? '' : text
  }
  const rows = (declaration?.payload.fields ?? [])
    .map((field) => {
      const label = resolveKey(field.labelKeys?.[0] ?? '')
      const raw = item.payload?.[field.name]
      const value = textOf(raw)
      if (label === '' || value === '') return undefined
      return Object.freeze({ name: field.name, label, value })
    })
    .filter((row): row is Readonly<{ name: string; label: string; value: string }> => row !== undefined)
  const tokens = tokenTotal(item.tokens)
  const actor = actorTitleOf(ctx.roster, item.actorKey, ctx.language)
  return (
    <div className="agent-task-detail__default" data-detail-default="generic">
      <p className="agent-task-detail__meta">
        {actor === '' ? ctx.copy.actorUnknown : actor}
        {' · '}
        {statusWordOf(ctx.copy, item.status)}
      </p>
      {rows.length === 0 ? null : (
        <dl className="agent-task-detail__fields">
          {rows.map((row) => (
            <div key={row.name} className="agent-task-detail__field" data-field={row.name}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {tokens === undefined ? null : (
        <p className="agent-task-detail__usage">
          {fillHallParams(ctx.copy.usageLine, { value: formatTokenCount(tokens) })}
        </p>
      )}
    </div>
  )
}

/** 按 kind 注册默认渲染（同一个 kind 重复注册后写覆盖先写；与业务注册的先后不影响结果）。 */
export function registerGenericDetailDefaults(kinds: readonly string[]): void {
  const renderer = (detail: WorkLogDetail): ReactElement | null => <GenericDetailFields detail={detail} />
  for (const kind of kinds) {
    if (kind.trim() === '') continue
    registerHallDetailDefault(kind, renderer)
  }
}
