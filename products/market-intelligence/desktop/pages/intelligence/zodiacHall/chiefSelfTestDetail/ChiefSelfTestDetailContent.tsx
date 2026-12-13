import type { ReactElement } from 'react'

/**
 * 「小道童 · 测试群能力」的详情内容（用户 2026-12-12，照 `演示-大纲已填.html`）。
 *
 * 排版三块，规矩两条：
 * 1. **一律「标签：值」**，不成句；数字等宽；
 * 2. **没有的整行/整组不画**，不写「暂无」「未记录」这类占位。
 *
 * 三块：
 * - 顶部一行：`通过 · 11 秒 · 手机已送达`（失败写卡在哪一步、卡在谁）；
 * - 步骤行：`时刻 · 角色 · 交了什么 · 用时`；
 * - 分组：开工前（群名 / 成员 / 点了谁）｜产物（两人各交的原文）｜群与协作（点名 / 交接 / 推送）。
 *
 * 只吃 payload（`detail.items.at(-1).payload`），不自己回查任何库。
 */
export type ChiefSelfTestPayload = Readonly<{
  roomName?: string
  members?: readonly string[]
  steps?: readonly Readonly<{ at?: string; actor?: string; data?: string; ms?: number }>[]
  ok?: boolean
  detail?: string
  seconds?: number
  channel?: string
  calledFirst?: string
  handoff?: string
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** 顶部那一行：通过/失败 + 用时 + 手机送没送到；缺哪个就不写哪一段。 */
export function chiefSelfTestHeadlineOf(payload: ChiefSelfTestPayload): string {
  const verdict = payload.ok === true ? '通过' : payload.ok === false ? '失败' : ''
  const seconds = typeof payload.seconds === 'number' && Number.isFinite(payload.seconds) ? `${Math.round(payload.seconds)} 秒` : ''
  const channel = textOf(payload.channel)
  const reason = textOf(payload.detail)
  const delivered = channel === '' ? '' : `手机已送达 · ${channel}`
  const tail = payload.ok === false && reason !== '' ? reason : delivered
  return [verdict, seconds, tail].filter((part) => part !== '').join(' · ')
}

/** 步骤行：`时刻 · 角色 · 交了什么 · 用时`；四段各自缺就跳过，整行没有任何事实就不出现。 */
export function chiefSelfTestStepsOf(
  payload: ChiefSelfTestPayload
): readonly Readonly<{ at: string; actor: string; data: string; ms: string }>[] {
  const steps = payload.steps ?? []
  return steps.flatMap((step) => {
    const at = textOf(step.at)
    const actor = textOf(step.actor)
    const data = textOf(step.data)
    const ms = typeof step.ms === 'number' && Number.isFinite(step.ms) ? `${Math.round(step.ms / 100) / 10} 秒` : ''
    if (actor === '' && data === '' && at === '') return []
    return [{ at, actor, data, ms }]
  })
}

/** 三个分组：组内一行事实都没有时**整组不出现**（返回 undefined）。 */
export function chiefSelfTestGroupsOf(
  payload: ChiefSelfTestPayload
): readonly Readonly<{ title: string; rows: readonly Readonly<{ label: string; value: string }>[] }>[] {
  const roomName = textOf(payload.roomName)
  const members = (payload.members ?? []).map(textOf).filter((name) => name !== '')
  const calledFirst = textOf(payload.calledFirst)
  const handoff = textOf(payload.handoff)
  const channel = textOf(payload.channel)

  const before = [
    ...(roomName === '' ? [] : [{ label: '群名', value: roomName }]),
    ...(members.length === 0 ? [] : [{ label: '成员', value: members.join('、') }]),
    ...(calledFirst === '' ? [] : [{ label: '点了谁', value: calledFirst }])
  ]
  const products = (payload.steps ?? []).flatMap((step) => {
    const actor = textOf(step.actor)
    const data = textOf(step.data)
    if (actor === '' || data === '') return []
    return [{ label: actor, value: data }]
  })
  const collaboration = [
    ...(calledFirst === '' ? [] : [{ label: '点名', value: calledFirst }]),
    ...(handoff === '' ? [] : [{ label: '交接', value: handoff }]),
    ...(channel === '' ? [] : [{ label: '推送', value: channel }])
  ]
  return [
    { title: '开工前', rows: before },
    { title: '产物', rows: products },
    { title: '群与协作', rows: collaboration }
  ]
}

/** 渲染：顶部一行 + 步骤行 + 三组「标签：值」。空的一切都不画。 */
export function ChiefSelfTestDetailContent({ payload, emptyLabel }: Readonly<{ payload: ChiefSelfTestPayload; emptyLabel: string }>): ReactElement {
  const headline = chiefSelfTestHeadlineOf(payload)
  const steps = chiefSelfTestStepsOf(payload)
  const groups = chiefSelfTestGroupsOf(payload)
  return (
    <div className="zodiac-hall__chief-selftest">
      {headline === '' ? null : <p className="zodiac-hall__chief-selftest-head">{headline}</p>}
      {steps.length === 0
        ? null
        : (
          <ul className="zodiac-hall__chief-selftest-steps">
            {steps.map((step, index) => (
              <li key={`${step.actor}-${index}`}>
                {[step.at, step.actor, step.data, step.ms].filter((part) => part !== '').join(' · ')}
              </li>
            ))}
          </ul>
        )}
      {/*
        规范 §12.7（用户 2026-12-13 选 A）：**分组框始终出现**，默认收起；
        展开后这一组没有内容就只写一行中性「暂无记录」——不许整块消失。
        「读不到」不在此列，那是块级错误态 + 重试。
      */}
      {groups.map((group) => (
        <details key={group.title} className="zodiac-hall__chief-selftest-group">
          <summary>{group.title}</summary>
          {group.rows.length === 0
            ? <p className="zodiac-hall__chief-selftest-empty">{emptyLabel}</p>
            : group.rows.map((row) => (
              <p key={`${group.title}-${row.label}`}>
                <span>{row.label}：</span>
                <span>{row.value}</span>
              </p>
            ))}
        </details>
      ))}
    </div>
  )
}
