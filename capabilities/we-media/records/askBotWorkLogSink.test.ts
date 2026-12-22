import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createWorkLogStoreCore } from '@platform/agent-hall/store/workLogStoreCore'
import { configureHallStreamTextResolvers } from '@platform/agent-hall/runtime/workLogStreamLine'
import { actorKeyOfBotName, writeAskBotWorkLog } from '@capabilities/we-media'

/**
 * `ask_bot` 记录写入（产品侧，§13.3）：过程与成稿**原样**进 `agent_hall_work_log`，一行一次 ask。
 *
 * 守四件：字段逐字透传（不解析子字段）、同一 requestKey 只落一行、名字映射不到不猜、无成稿记 failed。
 */
afterEach(() => { vi.restoreAllMocks() })

configureHallStreamTextResolvers({
  productOrSentiment: (_language, key) => key,
  product: (_language, key) => key
})

function seeded() {
  const database = new DatabaseSync(':memory:')
  return { database, workLog: createWorkLogStoreCore(database) }
}

function rows(database: DatabaseSync): readonly Record<string, unknown>[] {
  return database.prepare('select * from agent_hall_work_log order by seq').all() as Record<string, unknown>[]
}

const object = '关于〈量子偷币 21 秒，机器一台都没有〉的帖子'
const summary = '抗量子是机构入场券\n已交回'

const entry = (overrides: Partial<Parameters<typeof writeAskBotWorkLog>[1]> = {}) => ({
  kind: 'post' as const,
  processText: 'publish-angle 先判\n传导判断（C1–C6）',
  deliverable: '标题\n\n正文第一段。',
  botName: '巳蛇 · 新闻编辑部',
  requestKey: 'liuyao-post-1',
  at: Date.parse('2026-12-10T05:00:00.000Z'),
  object,
  summary,
  ...overrides
})

describe('ask_bot 记录写入', () => {
  it('过程与成稿逐字落进 payload，status 按有没有成稿', () => {
    const { database, workLog } = seeded()
    expect(writeAskBotWorkLog(workLog, entry())).toBe('written')

    const [row] = rows(database)
    expect(row!.work_key).toBe('askbot:liuyao-post-1')
    expect(row!.actor_key).toBe('zodiac-snake')
    expect(row!.status).toBe('succeeded')
    const payload = JSON.parse(String(row!.payload_json))
    expect(payload.processText).toBe('publish-angle 先判\n传导判断（C1–C6）')
    expect(payload.deliverable).toBe('标题\n\n正文第一段。')
  })

  it('殿上那格读得出「写帖 · 关于…」：对象进 title_params，两行摘要进 payload，且都不是空 {}', () => {
    const { database, workLog } = seeded()
    writeAskBotWorkLog(workLog, entry())

    const [row] = rows(database)
    // 空 `{}` 是这次的病根（用户 2026-12-11 截图：殿上只有「打卡」没有内容）。
    expect(row!.title_params_json).not.toBe('{}')
    const params = JSON.parse(String(row!.title_params_json)) as { object: string }
    expect(params.object).toBe(object)
    // 前缀「写帖 · 」由界面拼，库里存了就会变成「写帖 · 写帖 · …」。
    expect(params.object).not.toContain('写帖')
    const payload = JSON.parse(String(row!.payload_json)) as { summary: string }
    expect(payload.summary).toBe(summary)
    expect(payload.summary.split('\n')).toHaveLength(2)
  })

  it('对象是降级来的：原因一起存，不写字面空值', () => {
    const { database, workLog } = seeded()
    writeAskBotWorkLog(workLog, entry({
      object: '写一条帖子',
      objectFallback: 'material-title-missing',
      summary: '观点未交\n已交回',
      summaryFallback: 'judgment-missing',
      status: 'failed'
    }))
    const payload = JSON.parse(String(rows(database)[0]!.payload_json)) as Record<string, unknown>
    expect(payload.objectFallback).toBe('material-title-missing')
    expect(payload.summaryFallback).toBe('judgment-missing')
  })

  it('同一 requestKey 重复到达返回 duplicate，只落一行', () => {
    const { database, workLog } = seeded()
    expect(writeAskBotWorkLog(workLog, entry())).toBe('written')
    expect(writeAskBotWorkLog(workLog, entry())).toBe('duplicate')
    expect(rows(database)).toHaveLength(1)
  })

  it('没有成稿：status=failed，过程照样进记录', () => {
    const { database, workLog } = seeded()
    writeAskBotWorkLog(workLog, entry({ deliverable: '  ' }))
    expect(rows(database)[0]!.status).toBe('failed')
  })

  it('名字映射不到就不猜：整条跳过并留具名日志', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { database, workLog } = seeded()
    expect(writeAskBotWorkLog(workLog, entry({ botName: '不存在的角色 · 行当' }))).toBe('unmapped')
    expect(rows(database)).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith('askbot-record-actor-unmapped', expect.objectContaining({ botName: '不存在的角色 · 行当' }))
  })

  it('改名副本能映射回角色（「 · 时刻」前的角色名）', () => {
    expect(actorKeyOfBotName('巳蛇 · 05:42')).toBe('zodiac-snake')
  })
})
