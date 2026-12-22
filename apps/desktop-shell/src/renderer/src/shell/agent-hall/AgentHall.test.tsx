// @vitest-environment happy-dom
/**
 * B2b 壳层殿的渲染判据：
 *  - 只画主代理人一格（名册 lead；小弟不占格、灰色 lead 仍占格）；
 *  - 小弟写的行归并到所属 lead 的格（点 lead-a 看到两行，其中一行是 deputy 写的）；
 *  - 行内写真实执行者（真实 actorKey → 名册 title）；活动条也写真实执行者；
 *  - 卡片结论读 statusChip（labelKey 由产品 resolveText 解析），解不出退回该行状态词（不印键名）；
 *  - 丑牛事业部不画；抽屉骨架 + 默认渲染（通用字段）+ 业务覆盖优先。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActivitySnapshot } from '@platform/agent-hall/read/workLogActivity'
import type { WorkLogDetail, WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import { registerAgentAvatarUrls, resetAgentAvatarUrlsForTests } from '@platform/agent-hall/desktop/avatarUrls'
import { registerHallDetailContent, resetHallDetailContentsForTest } from '@platform/agent-hall/desktop/detailRegistry'
import { registerHallSurfacesPort, resetHallSurfacesPortForTests, type HallSurfaceDeclaration } from '@platform/agent-hall/contracts/surfaces'

import { platformText } from '../../i18n/platformText'

import { AgentHall } from './AgentHall'
import { AgentHallContainer } from './AgentHallContainer'
import { hallCopyOf } from './text'
import { hallDisplayRosterOf, hallLeadActors, hallNameRosterOf, policyOf } from './roster'
import type { AgentHallFeedPorts, AgentHallFeedState } from './agentHallFeed'

let root: Root | undefined

afterEach(async () => {
  await act(async () => root?.unmount())
  root = undefined
  document.body.innerHTML = ''
  resetHallDetailContentsForTest()
  resetAgentAvatarUrlsForTests()
  resetHallSurfacesPortForTests()
})

const T = '2026-12-17T10:00:00.000Z'

function itemOf(workKey: string, actorKey: string, status: WorkLogListItem['status'], extra: Partial<WorkLogListItem> = {}): WorkLogListItem {
  return {
    seq: 1, workKey, revision: 1, actorKey, moduleId: null, eventKind: 'work', status,
    titleKey: 'title.key', titleParams: { object: '对象' }, occurredAt: T, recordedAt: T,
    bodyState: 'ok', detailRef: {}, ...extra
  }
}

const roster = [
  { agentId: 'lead-a', capabilityId: 'cap-a', role: 'lead' as const, title: { 'zh-CN': '甲 · 场所A', 'en-US': 'A' }, color: 'sky', order: 1 },
  { agentId: 'lead-b', capabilityId: 'cap-b', role: 'lead' as const, title: { 'zh-CN': '乙 · 场所B', 'en-US': 'B' }, order: 2 },
  { agentId: 'deputy-a', capabilityId: 'cap-a', role: 'deputy' as const, ownerAgentId: 'lead-a', title: { 'zh-CN': '小甲 · 场所A', 'en-US': 'Deputy A' }, order: 3 }
]
const declarations = [
  { actorKey: 'lead-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work' as const], titleKeys: ['title.key'], detailRef: [], payload: { fields: [{ name: 'note', labelKeys: ['lbl.note'] }] } },
  { actorKey: 'lead-b', enabled: false, payloadSchemaVersion: 1, eventKinds: [] as const, titleKeys: [], detailRef: [], payload: { fields: [] } },
  { actorKey: 'deputy-a', enabled: true, payloadSchemaVersion: 1, eventKinds: ['work' as const], titleKeys: [], detailRef: [], payload: { fields: [] } }
]

const resolveText = (key: string): string => {
  if (key === 'chip.ok') return '已发布'
  if (key === 'title.key') return '甲 · 场所A · 研判'
  if (key === 'lbl.note') return '备注'
  return key
}

const projection: AgentHallProjection = { roster, fixedRoles: [], declarations, duty: { today: 2, lastAt: T, failed: 0 } }

const feedState = (items: readonly WorkLogListItem[], activity: WorkLogActivitySnapshot | null = null): AgentHallFeedState => ({
  items, cursor: items[0]?.seq ?? null, status: 'ready', unreadable: false, pendingNewRecords: 0, cursorReset: false,
  activity, hasMore: false, olderCursor: null, loadingOlder: false
})

async function mount(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(element))
  await act(async () => { await Promise.resolve(); await Promise.resolve() })
  return container
}

function hallProps(
  items: readonly WorkLogListItem[],
  activity: WorkLogActivitySnapshot | null = null,
  feedOverrides: Partial<AgentHallFeedState> = {}
) {
  const policy = policyOf(roster)
  const copy = hallCopyOf('zh-CN')
  return {
    feed: { ...feedState(items, activity), ...feedOverrides },
    actors: hallLeadActors(roster, declarations, 'zh-CN').map((actor) => ({ ...actor, running: 0, todayCount: 0, lastOccurredAt: null })),
    activity,
    duty: projection.duty,
    detail: null,
    roster,
    declarations,
    language: 'zh-CN' as const,
    copy,
    resolveText,
    timeOf: () => '10:00',
    dayOf: (iso: string) => iso.slice(0, 10),
    onRetry: () => undefined,
    onLoadNewer: () => undefined,
    onLoadEarlier: () => undefined,
    hasMore: false,
    loadingEarlier: false,
    onOpen: () => undefined,
    leadOf: (actorKey: string) => policy.leadOf(actorKey)
  }
}

describe('壳层殿空态：隐藏固定角色说明', () => {
  it('无可见行且隐藏的固定角色行数 > 0：显示同一句说明，不画 StateView 空态卡', async () => {
    const el = await mount(createElement(AgentHall, hallProps([], null, { hiddenFixedRoleCount: 2 })))
    expect(el.querySelector('.agent-hall__fixed-role-note')?.textContent)
      .toBe(platformText['zh-CN'].home.panels.tasksFixedRoleOnly)
    expect(el.querySelector('.state-view')).toBeNull()
  })

  it('确实一条记录都没有（隐藏固定角色行数 0）仍画原空态', async () => {
    const el = await mount(createElement(AgentHall, hallProps([], null, { hiddenFixedRoleCount: 0 })))
    expect(el.querySelector('.agent-hall__fixed-role-note')).toBeNull()
    expect(el.querySelector('.state-view')).not.toBeNull()
  })
})

describe('C7-1 点头像按 surfaces 选择', () => {
  const surface = (id: string, zh: string, extra: Partial<HallSurfaceDeclaration> = {}): HallSurfaceDeclaration => ({
    id,
    capabilityId: 'cap-a',
    kind: 'drawer',
    title: { 'zh-CN': zh, 'en-US': zh },
    component: { module: './ui/Entry', export: 'Entry' },
    ...extra
  })

  it('single/primary surface: click calls onOpenSurface with that surface', async () => {
    const opened: HallSurfaceDeclaration[] = []
    const entry = surface('cockpit', '合约驾驶舱', { primary: true })
    registerHallSurfacesPort({ surfacesOf: (capabilityId) => (capabilityId === 'cap-a' ? [entry] : []) })
    const el = await mount(createElement(AgentHall, {
      ...hallProps([]),
      onOpenSurface: (surface) => { opened.push(surface) }
    }))
    const button = el.querySelector('.agent-hall__actor[data-actor="lead-a"]') as HTMLButtonElement
    expect(button.getAttribute('data-surface-state')).toBe('open')
    await act(async () => button.click())
    expect(opened).toEqual([entry])
    expect(button.getAttribute('aria-pressed')).toBeNull()
    expect(button.getAttribute('aria-haspopup')).toBe('dialog')
    expect(el.querySelector('.agent-hall__filter-hint')).toBeNull()
  })

  it('multiple surfaces without primary: opens the platform menu and selecting calls onOpenSurface', async () => {
    const opened: HallSurfaceDeclaration[] = []
    const first = surface('first', '利率路径')
    const second = surface('second', '宏观指标')
    registerHallSurfacesPort({ surfacesOf: (capabilityId) => (capabilityId === 'cap-a' ? [first, second] : []) })
    const el = await mount(createElement(AgentHall, {
      ...hallProps([]),
      onOpenSurface: (surface) => { opened.push(surface) }
    }))
    const button = el.querySelector('.agent-hall__actor[data-actor="lead-a"]') as HTMLButtonElement
    expect(button.getAttribute('data-surface-state')).toBe('choose')
    await act(async () => { button.click() })
    expect(button.getAttribute('aria-pressed')).toBeNull()
    expect(button.getAttribute('aria-haspopup')).toBe('menu')
    expect(el.querySelector('.agent-hall__filter-hint')).toBeNull()
    const items = [...document.querySelectorAll<HTMLElement>('[data-context-menu] [role="menuitem"]')]
    expect(items.map((item) => item.textContent)).toEqual(['利率路径', '宏观指标'])
    await act(async () => { items[1]!.click() })
    expect(opened).toEqual([second])
    expect(el.querySelector('.agent-hall__filter-hint')).toBeNull()
    expect(document.querySelector('[data-context-menu]')).toBeNull()
  })

  it('no port or no declared surface: detail-only, no menu/open callback and no error', async () => {
    const opened: HallSurfaceDeclaration[] = []
    const el = await mount(createElement(AgentHall, {
      ...hallProps([]),
      onOpenSurface: (surface) => { opened.push(surface) }
    }))
    const button = el.querySelector('.agent-hall__actor[data-actor="lead-a"]') as HTMLButtonElement
    expect(button.getAttribute('data-surface-state')).toBe('detail-only')
    await act(async () => button.click())
    expect(opened).toEqual([])
    expect(document.querySelector('[data-context-menu]')).toBeNull()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-haspopup')).toBeNull()
    expect(el.querySelector('.agent-hall__filter-hint')?.textContent).toContain('甲')
  })
})

describe('壳层殿选中角色空态', () => {
  it('选中角色无记录时不空白：未启用落 disabled，启用无记录落 empty', async () => {
    const items = [itemOf('w:1', 'lead-a', 'succeeded')]
    const el = await mount(createElement(AgentHall, hallProps(items)))
    await act(async () => {
      ;(el.querySelector('.agent-hall__actor[data-actor="lead-b"]') as HTMLButtonElement).click()
    })
    const disabled = el.querySelector('.state-view[data-state="disabled"]')
    expect(disabled).not.toBeNull()
    expect(disabled?.textContent).toContain('这项能力平台侧还没接通')
    expect(el.querySelector('.agent-hall__card')).toBeNull()

    await act(async () => root?.unmount())
    root = undefined
    document.body.innerHTML = ''
    const enabledDeclarations = declarations.map((entry) =>
      entry.actorKey === 'lead-b' ? { ...entry, enabled: true } : entry)
    const enabledProps = {
      ...hallProps(items),
      declarations: enabledDeclarations,
      actors: hallLeadActors(roster, enabledDeclarations, 'zh-CN').map((actor) => ({
        ...actor, running: 0, todayCount: 0, lastOccurredAt: null
      }))
    }
    const enabledEl = await mount(createElement(AgentHall, enabledProps))
    await act(async () => {
      ;(enabledEl.querySelector('.agent-hall__actor[data-actor="lead-b"]') as HTMLButtonElement).click()
    })
    const empty = enabledEl.querySelector('.state-view[data-state="empty"]')
    expect(empty).not.toBeNull()
    expect(empty?.textContent).toContain('还没有发生过')
    expect(enabledEl.querySelector('.agent-hall__card')).toBeNull()
  })

  it('选中启用角色无可见记录但读取失败时落 error/unreadable，不冒充 empty', async () => {
    const items = [itemOf('w:1', 'lead-a', 'succeeded')]
    const enabledDeclarations = declarations.map((entry) =>
      entry.actorKey === 'lead-b' ? { ...entry, enabled: true } : entry)
    let retries = 0
    const unreadableProps = {
      ...hallProps(items, null, { unreadable: true, status: 'error' }),
      declarations: enabledDeclarations,
      actors: hallLeadActors(roster, enabledDeclarations, 'zh-CN').map((actor) => ({
        ...actor, running: 0, todayCount: 0, lastOccurredAt: null
      })),
      onRetry: () => { retries += 1 }
    }
    const el = await mount(createElement(AgentHall, unreadableProps))
    await act(async () => {
      ;(el.querySelector('.agent-hall__actor[data-actor="lead-b"]') as HTMLButtonElement).click()
    })
    const error = el.querySelector('.state-view[data-state="error"]')
    expect(error).not.toBeNull()
    expect(el.querySelector('.state-view[data-state="empty"]')).toBeNull()
    expect(el.querySelectorAll('.agent-hall__retry')).toHaveLength(0)
    expect(el.querySelector('.agent-hall__banner')).toBeNull()
    expect(el.querySelectorAll('.state-view__action')).toHaveLength(1)
    expect(error?.textContent).toContain('数据没有读出来')
    await act(async () => {
      ;(error?.querySelector('.state-view__action') as HTMLButtonElement).click()
    })
    expect(retries).toBe(1)
  })

  it('首次读失败：全页只留卡内一颗重试，无横幅无底部按钮', async () => {
    const el = await mount(createElement(AgentHall, hallProps([], null, { status: 'error', unreadable: true })))
    expect(el.querySelector('.state-view[data-state="error"]')).not.toBeNull()
    expect(el.querySelectorAll('.state-view__action')).toHaveLength(1)
    expect(el.querySelector('.agent-hall__banner')).toBeNull()
    expect(el.querySelectorAll('.agent-hall__retry')).toHaveLength(0)
  })

  it('有缓存行但刷新失败：只保留顶部横幅一颗重试（不选角色或选中行角色），duty 同屏不添第二颗', async () => {
    const items = [itemOf('w:1', 'lead-a', 'succeeded')]
    let retries = 0
    const props = {
      ...hallProps(items, null, { status: 'error', unreadable: true }),
      duty: null,
      onRetry: () => { retries += 1 }
    }
    const el = await mount(createElement(AgentHall, props))
    expect(el.querySelectorAll('.agent-hall__retry')).toHaveLength(1)
    expect(el.querySelector('.agent-hall__banner .agent-hall__retry')).not.toBeNull()
    expect(el.querySelector('.agent-hall__card')).not.toBeNull()
    expect(el.querySelector('.state-view__action')).toBeNull()
    await act(async () => {
      ;(el.querySelector('.agent-hall__actor[data-actor="lead-a"]') as HTMLButtonElement).click()
    })
    expect(el.querySelectorAll('.agent-hall__retry')).toHaveLength(1)
    await act(async () => {
      ;(el.querySelector('.agent-hall__banner .agent-hall__retry') as HTMLButtonElement).click()
    })
    expect(retries).toBe(1)
  })

  it('选中未启用格且读取失败：只保留顶部横幅一颗重试且点击触发一次', async () => {
    const items = [itemOf('w:1', 'lead-a', 'succeeded')]
    let retries = 0
    const el = await mount(createElement(AgentHall, {
      ...hallProps(items, null, { status: 'error', unreadable: true }),
      onRetry: () => { retries += 1 }
    }))
    await act(async () => {
      ;(el.querySelector('.agent-hall__actor[data-actor="lead-b"]') as HTMLButtonElement).click()
    })
    expect(el.querySelector('.state-view[data-state="disabled"]')).not.toBeNull()
    expect(el.querySelectorAll('.agent-hall__retry')).toHaveLength(1)
    expect(el.querySelector('.state-view__action')).toBeNull()
    await act(async () => {
      ;(el.querySelector('.agent-hall__retry') as HTMLButtonElement).click()
    })
    expect(retries).toBe(1)
  })
})

describe('壳层殿渲染', () => {
  const items = [
    itemOf('w:1', 'lead-a', 'running', { seq: 1, statusChip: { labelKey: 'chip.ok', tone: 'ok' } }),
    itemOf('w:2', 'deputy-a', 'succeeded', { seq: 2 }),
    itemOf('w:3', 'lead-b', 'failed', { seq: 3 })
  ]
  const activity: WorkLogActivitySnapshot = {
    revision: 1,
    items: [{ actorKey: 'deputy-a', workKey: 'w:2', step: 'analyzing', startedAt: T, lastBeatAt: T, stalled: false }]
  }

  it('只画主代理人一格；小弟写的行归并到 lead 格；行内写真实执行者；chip 解析不出退回状态词', async () => {
    const el = await mount(createElement(AgentHall, hallProps(items, activity)))
    const cells = [...el.querySelectorAll('.agent-hall__actor')].map((node) => node.getAttribute('data-actor'))
    expect(cells).toEqual(['lead-a', 'lead-b'])
    expect(el.querySelector('.agent-hall__actor[data-actor="lead-b"]')?.getAttribute('data-enabled')).toBe('false')
    expect(el.textContent).not.toContain('事业部')

    // 卡片：三行，deputy 那一行头写真实执行者（小甲），不是改写成的甲
    const cards = [...el.querySelectorAll('.agent-hall__card')]
    expect(cards).toHaveLength(3)
    const rows = cards.map((card) => ({
      actor: card.closest('li')?.getAttribute('data-actor'),
      who: card.querySelector('.agent-hall__card-who')?.textContent ?? '',
      pill: card.querySelector('.status-pill__label')?.textContent ?? ''
    }))
    expect(rows.find((row) => row.actor === 'deputy-a')?.who).toContain('小甲')
    // chip 解析得出来就用它；解析不出的退回该行状态词
    expect(rows.find((row) => row.actor === 'lead-a')?.pill).toBe('已发布')
    expect(rows.find((row) => row.actor === 'deputy-a')?.pill).toBe('已完成')
    // 活动条写真实执行者 + 步骤词
    expect(el.querySelector('.agent-hall__activity')?.textContent).toContain('小甲')
    expect(el.querySelector('.agent-hall__activity')?.textContent).toContain('分析中')

    // 点 lead-a 这一格：看到自己的行 + 小弟写的行（归并），看不到 lead-b 的行
    await act(async () => {
      ;(el.querySelector('.agent-hall__actor[data-actor="lead-a"]') as HTMLButtonElement).click()
    })
    const filtered = [...el.querySelectorAll('.agent-hall__card')].map((card) => card.closest('li')?.getAttribute('data-actor'))
    expect([...filtered].sort()).toEqual(['deputy-a', 'lead-a'])
  })

  it('不占格的名字表给其余角色取名：zodiac-rat 的活动条与卡片显示子鼠，不新增岗位格', async () => {
    const lookup = hallNameRosterOf(roster, [{
      agentId: 'zodiac-rat',
      title: { 'zh-CN': '子鼠', 'en-US': 'Rat' },
      roleTitle: { 'zh-CN': '行情观察台', 'en-US': 'Market watch' },
      color: 'sky'
    }])
    const ratItem = itemOf('w:rat', 'zodiac-rat', 'succeeded', { seq: 4 })
    const ratActivity: WorkLogActivitySnapshot = {
      revision: 1,
      items: [{ actorKey: 'zodiac-rat', workKey: 'w:rat', step: 'analyzing', startedAt: T, lastBeatAt: T, stalled: false }]
    }
    const el = await mount(createElement(AgentHall, {
      ...hallProps([ratItem], ratActivity),
      roster: lookup
    }))
    expect(el.querySelector('.agent-hall__activity')?.textContent).toContain('子鼠')
    expect(el.querySelector('.agent-hall__activity')?.textContent).not.toContain('未知角色')
    expect(el.querySelector('.agent-hall__card')?.textContent).toContain('子鼠')
    expect(el.querySelector('.agent-hall__card')?.textContent).not.toContain('未知角色')
    // 岗位格仍只有原名册的 lead；子鼠不占格。
    const cells = [...el.querySelectorAll('.agent-hall__actor')].map((node) => node.getAttribute('data-actor'))
    expect(cells).toEqual(['lead-a', 'lead-b'])
    expect(cells).not.toContain('zodiac-rat')
  })

  it('Container 从投影 directory 取名：zodiac-rat 的活动条显示子鼠，不占岗位格', async () => {
    const ratProjection: AgentHallProjection = {
      ...projection,
      directory: [{
        agentId: 'zodiac-rat',
        title: { 'zh-CN': '子鼠', 'en-US': 'Rat' },
        roleTitle: { 'zh-CN': '行情观察台', 'en-US': 'Market watch' },
        color: 'sky'
      }]
    }
    const ratPage: WorkLogPage = {
      items: [itemOf('w:rat', 'zodiac-rat', 'succeeded', { seq: 4 })],
      nextAfterSeq: 4, nextBeforeSeq: null, oldestSeq: 4, hasMore: false, cursorExpired: false
    }
    const activity: WorkLogActivitySnapshot = {
      revision: 1,
      items: [{ actorKey: 'zodiac-rat', workKey: 'w:rat', step: 'analyzing', startedAt: T, lastBeatAt: T, stalled: false }]
    }
    const ports: AgentHallFeedPorts = {
      list: async () => ratPage,
      subscribe: () => () => undefined,
      subscribeActivity: () => () => undefined,
      activity: async () => activity
    }
    const client = {
      list: async () => ratPage,
      detail: async () => ({ workKey: 'w:rat', items: ratPage.items, bodyState: 'ok' as const }),
      activity: async () => activity,
      statusSummary: async () => [],
      completeness: async () => ({ cutoff: T, historical: 0, byActor: [] }),
      projection: async () => ratProjection
    }
    const el = await mount(createElement(AgentHallContainer, {
      resolveText: (key: string) => key,
      client: client as never,
      ports,
      projection: ratProjection
    }))
    expect(el.querySelector('.agent-hall__activity')?.textContent).toContain('子鼠')
    expect(el.querySelector('.agent-hall__activity')?.textContent).not.toContain('未知角色')
    const cells = [...el.querySelectorAll('.agent-hall__actor')].map((node) => node.getAttribute('data-actor'))
    expect(cells).toEqual(['lead-a', 'lead-b'])
    expect(cells).not.toContain('zodiac-rat')
  })

  it('点行开抽屉：骨架 + 默认通用渲染；业务注册覆盖默认（overrides 优先）', async () => {
    const detail: WorkLogDetail = {
      workKey: 'w:1',
      items: [{ ...items[0]!, payload: { note: '这是一句备注' }, detailRef: {} }],
      bodyState: 'ok'
    }
    const page: WorkLogPage = { items: [items[0]!], nextAfterSeq: 1, nextBeforeSeq: null, oldestSeq: 1, hasMore: false, cursorExpired: false }
    const ports: AgentHallFeedPorts = {
      list: async () => page,
      subscribe: () => () => undefined,
      subscribeActivity: () => () => undefined,
      activity: async () => ({ revision: 1, items: [] })
    }
    const client = {
      list: async () => page,
      detail: async () => detail,
      activity: async () => ({ revision: 1, items: [] as const }),
      statusSummary: async () => [],
      completeness: async () => ({ cutoff: T, historical: 0, byActor: [] }),
      projection: async () => projection
    }
    const el = await mount(createElement(AgentHallContainer, {
      resolveText: (key: string) => key,
      client: client as never,
      ports,
      projection,
      detailOf: async () => detail
    }))
    await act(async () => {
      ;(el.querySelector('.agent-hall__card') as HTMLButtonElement).click()
    })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const drawer = document.querySelector('.agent-task-detail')
    expect(drawer).not.toBeNull()
    const body = document.querySelector('.agent-task-detail__body')?.textContent ?? ''
    // resolveText 对 lbl.note 返回键名 → 默认渲染跳过那一格、不印键名；默认块照常画结论/对象
    expect(body).not.toContain('lbl.note')
    expect(body).toContain('「对象」')

    // 业务注册覆盖默认：关掉再开（同 kind 下次解析时业务渲染胜出）
    await act(async () => {
      ;(document.querySelector('.agent-task-detail__mask') as HTMLElement).click()
    })
    registerHallDetailContent('lead-a', () => createElement('div', { 'data-probe': 'business' }, '业务详情'))
    await act(async () => {
      ;(el.querySelector('.agent-hall__card') as HTMLButtonElement).click()
    })
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(document.querySelector('[data-probe="business"]')).not.toBeNull()
  })

  it('注册了头像 URL 的 12 格都画 <img src>；未注册退化色环（首字），不编图', async () => {
    const twelve = Array.from({ length: 12 }, (_, index) => {
      const suffix = String.fromCharCode(97 + index)
      return {
        agentId: `zodiac-${suffix}`,
        capabilityId: `cap-${suffix}`,
        role: 'lead' as const,
        title: { 'zh-CN': `生肖-${suffix}`, 'en-US': `Zodiac ${suffix}` },
        order: index + 1
      }
    })
    const props = hallProps([])
    const manyProps = {
      ...props,
      roster: twelve,
      declarations: twelve.map((entry) => ({
        actorKey: entry.agentId,
        enabled: true,
        payloadSchemaVersion: 1,
        eventKinds: ['work' as const],
        titleKeys: [],
        detailRef: [],
        payload: { fields: [] }
      })),
      actors: hallLeadActors(twelve, [], 'zh-CN').map((actor) => ({ ...actor, running: 0, todayCount: 0, lastOccurredAt: null }))
    }
    // 未注册：12 格退化色环首字，没有 <img>。
    const plain = await mount(createElement(AgentHall, manyProps))
    expect(plain.querySelectorAll('.agent-hall__actor')).toHaveLength(12)
    expect(plain.querySelectorAll('.agent-hall__actor-avatar-img')).toHaveLength(0)
    await act(async () => root?.unmount())
    document.body.innerHTML = ''

    // 注册后：12 格都出 <img src>。
    const map: Record<string, string> = {}
    for (const entry of twelve) map[entry.agentId] = `/asset/${entry.agentId}.png`
    registerAgentAvatarUrls(map)
    const registered = await mount(createElement(AgentHall, manyProps))
    const images = [...registered.querySelectorAll<HTMLImageElement>('.agent-hall__actor-avatar-img')]
    expect(images).toHaveLength(12)
    expect(images.map((image) => image.getAttribute('src'))).toEqual(twelve.map((entry) => `/asset/${entry.agentId}.png`))
  })

  it('交接在卡面显示：交出方写「已交给 X」，接手方写「从 X 接手」', async () => {
    const handoffItems = [
      itemOf('w:handoff', 'lead-a', 'running', { seq: 1, handoffTo: 'lead-b' }),
      itemOf('w:accept', 'lead-b', 'running', { seq: 2, acceptedFrom: 'lead-a' })
    ]
    const el = await mount(createElement(AgentHall, hallProps(handoffItems)))
    const lines = [...el.querySelectorAll('.agent-hall__card-handoff')].map((node) => node.textContent)
    expect(lines).toContain('已交给 乙 · 场所B')
    expect(lines).toContain('从 甲 · 场所A 接手')
  })

  it('固定角色 channel-bot 行头显示「祖师爷 · 频道应答」，不显示未知角色', async () => {
    const displayRoster = hallDisplayRosterOf(roster, [
      { agentId: 'channel-bot', seat: 'external', title: { 'zh-CN': '祖师爷', 'en-US': 'Founder' } }
    ])
    const resolveWithChannel = (key: string): string => {
      if (key === 'workLog.hall.channelReply') return '频道应答'
      if (key === 'workLog.hall.action.channel-bot') return '频道应答'
      return resolveText(key)
    }
    const props = {
      ...hallProps([
        itemOf('w:channel', 'channel-bot', 'succeeded', {
          seq: 1,
          titleKey: 'workLog.hall.channelReply'
        })
      ]),
      roster: displayRoster,
      resolveText: resolveWithChannel
    }
    const el = await mount(createElement(AgentHall, props))
    const card = el.querySelector('.agent-hall__card')
    expect(card?.querySelector('.agent-hall__card-who')?.textContent).toContain('祖师爷')
    expect(card?.textContent).toContain('频道应答')
    expect(el.textContent).not.toContain('未知角色')
    // 固定角色不占殿的格子（只画名册 lead）。
    expect(el.querySelectorAll('.agent-hall__actor')).toHaveLength(2)
  })
})
