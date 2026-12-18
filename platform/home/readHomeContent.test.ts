/**
 * 首页静态内容校验器的判据。
 *
 * 每条都对应一个**真实会发生的坏形状**（拼错字段、少一侧翻译、引用不存在的角色、百分比越界），
 * 而且断言的是「返回什么」而不是「抛不抛」：坏形状必须回 `ok:false`/`null`，页面才知道该显示错误态。
 */
import { describe, expect, it } from 'vitest'

import { readHomeContentModule, readHomeScreenSnapshot } from './readHomeContent'

const text = (value: string) => ({ 'zh-CN': value, 'en-US': value })

function validSnapshot(): Record<string, unknown> {
  return {
    title: text('总览'),
    terminalTitle: text('shell'),
    terminalIntro: [{ text: text('boot') }],
    duty: { actorId: 'beta', label: text('值守'), facts: [text('今日 —')] },
    usage: { title: text('用量'), meta: text('演示') },
    roles: [
      { id: 'alpha', kind: 'lead', name: text('甲'), roleTitle: text('调度'), status: 'active', accent: '#3dfff0', roleColor: 'sky', usagePercent: 89 },
      {
        id: 'beta',
        kind: 'external',
        name: text('乙'),
        roleTitle: text('对外'),
        status: 'busy',
        accent: '#ffd36b',
        avatarUrl: 'avatar.png',
        ordinal: '01',
        channels: [text('X')],
        usagePercent: 53
      },
      { id: 'gamma', kind: 'member', name: text('丙'), roleTitle: text('观察'), status: 'offline', accent: '#8b6bff' }
    ],
    tasks: [
      { id: 't1', day: '2026-12-16', actorName: text('甲 · 调度'), actorId: 'alpha', job: text('派工'), time: '09:05', badge: text('已完成'), tone: 'default' }
    ],
    flows: [
      { kind: 'dispatch', from: 'alpha', to: 'gamma', label: text('派工'), title: text('派工'), tone: 'gold' },
      { kind: 'external', label: text('外发'), title: text('外发'), tone: 'lime' }
    ],
    floats: [{ text: text('总线'), follow: 'alpha', dx: 0, dy: 95, tone: 'hot' }],
    externalLinks: ['gamma']
  }
}

const roleAt = (snapshot: Record<string, unknown>, index: number): Record<string, unknown> =>
  (snapshot.roles as Record<string, unknown>[])[index] as Record<string, unknown>
const taskAt = (snapshot: Record<string, unknown>, index: number): Record<string, unknown> =>
  (snapshot.tasks as Record<string, unknown>[])[index] as Record<string, unknown>

function moduleWith(homeContent: unknown): Record<string, unknown> {
  return { homeContent }
}

describe('readHomeScreenSnapshot', () => {
  it('合法快照原样通过（字段名与形状逐项保留）', () => {
    const snapshot = readHomeScreenSnapshot(validSnapshot())
    expect(snapshot).not.toBeNull()
    expect(snapshot?.roles.map((role) => role.id)).toEqual(['alpha', 'beta', 'gamma'])
    expect(snapshot?.roles[0]?.usagePercent).toBe(89)
    expect(snapshot?.roles[0]?.roleColor).toBe('sky')
    expect(snapshot?.flows[1]).toMatchObject({ kind: 'external', tone: 'lime' })
    expect(snapshot?.flows[1]).not.toHaveProperty('from')
    expect(snapshot?.flows[1]).not.toHaveProperty('to')
    expect(snapshot?.floats?.[0]?.follow).toBe('alpha')
  })

  it('拼错的字段名整份拒绝（不许静默变成空）', () => {
    const broken = { ...validSnapshot(), terminalTitley: text('shell') }
    expect(readHomeScreenSnapshot(broken)).toBeNull()
    expect(readHomeContentModule(moduleWith(broken))).toMatchObject({ ok: false })
  })

  it('四个旧装饰字段整份拒收（删掉的键不许回来）', () => {
    // 逐条循环而不是塞进一个对象：塞一起时只要有一个键被重新允许，另外三个仍会把它拒掉，用例照样绿。
    for (const key of ['titleAccent', 'subtitle', 'topologyTemplate', 'hud']) {
      expect(readHomeScreenSnapshot({ ...validSnapshot(), [key]: text('x') })).toBeNull()
    }
  })

  it('少一侧翻译整份拒绝（切英文不能整页还是中文）', () => {
    const broken = { ...validSnapshot(), title: { 'zh-CN': '总览', 'en-US': '   ' } }
    expect(readHomeScreenSnapshot(broken)).toBeNull()
  })

  it('角色 id 重复、零角色、超过 14 条都拒绝', () => {
    const base = validSnapshot()
    const duplicate = { ...base, roles: [roleAt(base, 0), roleAt(base, 0)] }
    expect(readHomeScreenSnapshot(duplicate)).toBeNull()
    expect(readHomeScreenSnapshot({ ...base, roles: [] })).toBeNull()
    const many = Array.from({ length: 15 }, (_, index) => ({ ...roleAt(base, 0), id: `role-${index}` }))
    expect(readHomeScreenSnapshot({ ...base, roles: many })).toBeNull()
  })

  it('百分比越界、位移不是有限数都拒绝（NaN 混进布局会静默错位）', () => {
    const base = validSnapshot()
    const overPercent = {
      ...base,
      roles: [{ ...roleAt(base, 0), usagePercent: 120 }]
    }
    expect(readHomeScreenSnapshot(overPercent)).toBeNull()
    expect(readHomeScreenSnapshot({ ...base, floats: [{ text: text('总线'), dx: 'abc' }] })).toBeNull()
  })

  it('状态闭集含第五档 idle（待命）；闭集外的状态词仍拒绝', () => {
    const base = validSnapshot()
    const idle = readHomeScreenSnapshot({
      ...base,
      roles: [roleAt(base, 0), roleAt(base, 1), { ...roleAt(base, 2), status: 'idle' }]
    })
    expect(idle?.roles[2]?.status).toBe('idle')
    expect(readHomeScreenSnapshot({ ...base, roles: [{ ...roleAt(base, 0), status: 'sleeping' }] })).toBeNull()
  })

  it('引用不存在的角色一律拒绝（记录、值班、流程、浮层、对外通道）', () => {
    const base = validSnapshot()
    expect(
      readHomeScreenSnapshot({ ...base, tasks: [{ ...taskAt(base, 0), actorId: 'nobody' }] })
    ).toBeNull()
    expect(readHomeScreenSnapshot({ ...base, duty: { actorId: 'nobody', label: text('x'), facts: [] } })).toBeNull()
    expect(readHomeScreenSnapshot({ ...base, externalLinks: ['nobody'] })).toBeNull()
    expect(
      readHomeScreenSnapshot({
        ...base,
        flows: [{ kind: 'dispatch', from: 'alpha', to: 'nobody', label: text('x'), title: text('y') }]
      })
    ).toBeNull()
  })

  it('对外流程两端都不填：填起点或终点都不合法', () => {
    // 设计稿里这条流程从「对外频道」那一格向外发，位置由座位性质定；写端点等于第二套定位口径。
    const withSource = {
      ...validSnapshot(),
      flows: [{ kind: 'external', from: 'alpha', label: text('x'), title: text('y') }]
    }
    const withTarget = {
      ...validSnapshot(),
      flows: [{ kind: 'external', to: 'beta', label: text('x'), title: text('y') }]
    }
    expect(readHomeScreenSnapshot(withSource)).toBeNull()
    expect(readHomeScreenSnapshot(withTarget)).toBeNull()
    expect(readHomeContentModule(moduleWith(withTarget))).toMatchObject({ ok: false })
  })

  it('头像可以缺（退化，不是整页拒绝）', () => {
    const snapshot = readHomeScreenSnapshot(validSnapshot())
    expect(snapshot?.roles[0]?.avatarUrl).toBeUndefined()
    expect(snapshot?.roles[1]?.avatarUrl).toBe('avatar.png')
  })
})

describe('readHomeContentModule', () => {
  it('没有贡献与贡献坏了是两种结果（都不是「成功但空」）', () => {
    expect(readHomeContentModule({})).toEqual({ ok: false, reason: 'module exports no homeContent' })
    expect(readHomeContentModule(moduleWith({ title: 'oops' }))).toMatchObject({ ok: false })
  })

  it('模块本身不是对象时也给理由（不抛）', () => {
    expect(readHomeContentModule(null)).toMatchObject({ ok: false })
  })

  it('合法模块回 ok + 校验后的快照', () => {
    const result = readHomeContentModule(moduleWith(validSnapshot()))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.roles).toHaveLength(3)
  })

  it('坏形状的理由能指到具体字段（诊断进日志，不进界面）', () => {
    const result = readHomeContentModule(moduleWith({ ...validSnapshot(), roles: 'nope' }))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toContain('roles')
  })
})
