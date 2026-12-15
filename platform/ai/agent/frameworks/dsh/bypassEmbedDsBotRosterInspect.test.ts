import { describe, expect, it } from 'vitest'

import type { DsBotRosterPlan } from './bypassEmbedDsBotRoster.ts'
import { inspectRosterPending, isRosterEmpty } from './bypassEmbedDsBotRosterInspect.ts'

const plan = (id: string, name: string, avatarImage?: string): DsBotRosterPlan => ({
  id,
  name,
  role: `${name} 的职责`,
  color: 'violet',
  shape: 'kitty',
  model: 'deepseek-official/deepseek-flash',
  instructions: `${name} 的人设`,
  ...(avatarImage === undefined ? {} : { avatarImage })
})

const bot = (id: string, name: string, instructions: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  instructions,
  ...extra
})

describe('清单 vs 花名册：只算不写', () => {
  it('完全一致 → 没有待应用项', () => {
    const items = inspectRosterPending({
      plans: [plan('zodiac-rat', '子鼠 · 行情观察台')],
      bots: [bot('session-rat', '子鼠 · 行情观察台', '子鼠 · 行情观察台 的人设')],
      rosterMap: { 'zodiac-rat': 'session-rat' }
    })
    expect(items).toEqual([])
  })

  it('缺角色 → create', () => {
    const items = inspectRosterPending({ plans: [plan('zodiac-rat', '子鼠 · 行情观察台')], bots: [], rosterMap: {} })
    expect(items).toEqual([{ kind: 'create', roleId: 'zodiac-rat', name: '子鼠 · 行情观察台' }])
  })

  it('人设不一致 → instructions（这是「待应用」，不是自动同步）', () => {
    const items = inspectRosterPending({
      plans: [plan('zodiac-rat', '子鼠 · 行情观察台')],
      bots: [bot('session-rat', '子鼠 · 行情观察台', '旧的')],
      rosterMap: { 'zodiac-rat': 'session-rat' }
    })
    expect(items.map((item) => item.kind)).toEqual(['instructions'])
  })

  it('有图头像没补 → avatar；用户改过的（已有图）不算', () => {
    const planWithImage = plan('zodiac-rat', '子鼠 · 行情观察台', 'data:image/jpeg;base64,AAA')
    const missing = inspectRosterPending({
      plans: [planWithImage],
      bots: [bot('session-rat', '子鼠 · 行情观察台', '子鼠 · 行情观察台 的人设')],
      rosterMap: { 'zodiac-rat': 'session-rat' }
    })
    expect(missing.map((item) => item.kind)).toEqual(['avatar'])

    const userOwn = inspectRosterPending({
      plans: [planWithImage],
      bots: [bot('session-rat', '子鼠 · 行情观察台', '子鼠 · 行情观察台 的人设', { avatarImage: 'data:image/png;base64,USER' })],
      rosterMap: { 'zodiac-rat': 'session-rat' }
    })
    expect(userOwn).toEqual([])
  })

  it('退役角色还在 → retire（带名字，界面按名字显示）', () => {
    const items = inspectRosterPending({
      plans: [],
      bots: [bot('session-old', '舆情分析师', 'x')],
      rosterMap: {}
    })
    expect(items).toEqual([{ kind: 'retire', roleId: 'news-sentiment-analyst', name: '舆情分析师' }])
  })

  it('祖师爷缺失或人设过期 → channel-bot', () => {
    const missing = inspectRosterPending({
      plans: [],
      bots: [],
      rosterMap: {},
      channelBot: { name: '祖师爷', instructions: '新规则' }
    })
    expect(missing.map((item) => item.kind)).toEqual(['channel-bot'])

    const stale = inspectRosterPending({
      plans: [],
      bots: [bot('session-channel', '祖师爷', '旧规则')],
      rosterMap: {},
      channelBot: { name: '祖师爷', instructions: '新规则' }
    })
    expect(stale.map((item) => item.kind)).toEqual(['channel-bot'])
  })
})

describe('首次安装的判据（唯一允许自动建的一次）', () => {
  it('映射为空且一个角色都没建过 → 首次', () => {
    expect(isRosterEmpty({ plans: [plan('zodiac-rat', '子鼠 · 行情观察台')], bots: [], rosterMap: {} })).toBe(true)
  })

  it('映射有记录 → 不是首次（哪怕 bot 被手工删了，也只补缺）', () => {
    expect(isRosterEmpty({
      plans: [plan('zodiac-rat', '子鼠 · 行情观察台')],
      bots: [],
      rosterMap: { 'zodiac-rat': 'session-gone' }
    })).toBe(false)
  })

  it('已有同名角色 → 不是首次', () => {
    expect(isRosterEmpty({
      plans: [plan('zodiac-rat', '子鼠 · 行情观察台')],
      bots: [bot('session-rat', '子鼠 · 行情观察台', 'x')],
      rosterMap: {}
    })).toBe(false)
  })
})
