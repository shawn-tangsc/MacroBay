/**
 * 壳层殿的**默认详情渲染**（B2b-2b，§9.8）：只基于通用字段——结论、对象、声明里可见的
 * 字段（`payload` 取值、`computedFields` 优先、值键/布尔走统一词）；不认识任何业务详情类型。
 * 业务详情由产品/能力通过 `registerHallDetailContent` 覆盖（overrides 永远优先）。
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
import { fillHallParams, type HallCopy } from './text'
import { latestWorkLogItemOf } from './latest'
import { visibleFieldPairs } from './detailFields'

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

/**
 * 默认内容（用户 2026-12-12）：先把能显示的都显示出来，顺序按读者最关心的——
 * 结论在最上面，然后是对象，再是这一条记录里的可见字段；缺哪一块就不画哪一块，不写占位字。
 */
function defaultDetailContent(detail: WorkLogDetail): ReactElement | null {
  const ctx = context
  if (ctx === undefined) return null
  const item = latestWorkLogItemOf(detail.items)
  if (item === undefined) return null
  const conclusion = (item.summary ?? '').trim() !== '' ? (item.summary ?? '').trim() : (detail.body?.text ?? '').trim()
  const rawObject = (item.titleParams as Record<string, unknown> | undefined)?.object
  const object = typeof rawObject === 'string' ? rawObject.trim() : ''
  const pairs = visibleFieldPairs(detail, ctx.declarations, ctx.resolveText, {
    yes: ctx.copy.booleanYes,
    no: ctx.copy.booleanNo
  })
  if (conclusion === '' && object === '' && pairs.length === 0) return null
  return (
    <div className="agent-hall__detail-default">
      {conclusion === '' ? null : <p className="agent-hall__detail-conclusion">{conclusion}</p>}
      {object === '' ? null : <p className="agent-hall__detail-object">{fillHallParams(ctx.copy.subject, { object })}</p>}
      {pairs.length === 0 ? null : (
        <dl className="agent-hall__fields">
          {pairs.map((pair) => (
            <div key={pair.label}>
              <dt>{pair.label}</dt>
              <dd>{pair.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** 按 kind 注册默认渲染（同一个 kind 重复注册后写覆盖先写；与业务注册的先后不影响结果）。 */
export function registerGenericDetailDefaults(kinds: readonly string[]): void {
  const renderer = (detail: WorkLogDetail): ReactElement | null => defaultDetailContent(detail)
  for (const kind of kinds) {
    if (kind.trim() === '') continue
    registerHallDetailDefault(kind, renderer)
  }
}
