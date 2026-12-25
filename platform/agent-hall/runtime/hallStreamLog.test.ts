import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { registerAgentHallEventSender, type AgentHallStreamPayload } from './events'
import {
  HALL_STREAM_COALESCE_MS,
  HALL_STREAM_LIMIT,
  HALL_STREAM_BUSINESS_MAX_LINES,
  HALL_STREAM_BUSINESS_RETENTION_MS,
  HALL_STREAM_RETENTION_MS,
  HALL_STREAM_ROUTINE_MAX_LINES,
  HALL_STREAM_TEXT_LIMIT,
  appendHallLine,
  configureHallStreamLog,
  readHallLines,
  parseHallStreamQuery,
  readHallStreamPage,
  resetHallStreamForTests,
  sanitizeHallLineText
} from './hallStreamLog'

const events: Array<{ event: string; payload: unknown }> = []
const temps: string[] = []

function tempLogPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hall-stream-'))
  temps.push(dir)
  return join(dir, 'logs', 'zodiac-bus.log')
}

beforeEach(() => {
  resetHallStreamForTests()
  events.length = 0
  registerAgentHallEventSender((event, payload) => events.push({ event, payload }))
})

afterEach(() => {
  registerAgentHallEventSender(undefined)
  resetHallStreamForTests()
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('zsh 流水（落盘 + 24h 保留）', () => {
  it('写入即落盘：脱敏/截断后的整行（含 parts/roleColor/actorKey/routine/at）可还原', () => {
    const path = tempLogPath()
    configureHallStreamLog({ filePath: path })
    const line = appendHallLine({
      text: '子鼠 · 行情观察 · 失败',
      parts: [{ kind: 'title', text: '子鼠 · 行情观察 · ' }, { kind: 'failure', text: '失败' }],
      roleColor: 'sky',
      actorKey: 'zodiac-rat'
    })
    appendHallLine({ text: '申猴 · 定时采集 · 完成', routine: true })
    const fileLines = readFileSync(path, 'utf8').trim().split('\n').map((row) => JSON.parse(row) as Record<string, unknown>)
    expect(fileLines).toHaveLength(2)
    expect(fileLines[0]).toMatchObject({
      seq: line.seq, text: line.text, roleColor: 'sky', actorKey: 'zodiac-rat',
      parts: [{ kind: 'title', text: '子鼠 · 行情观察 · ' }, { kind: 'failure', text: '失败' }]
    })
    expect(Number.isFinite(Date.parse(String(fileLines[0]!.at)))).toBe(true)
    expect(fileLines[1]!.routine).toBe(true)
  })

  it('凭据/正文不进文件：落盘的是脱敏且截断后的文本', () => {
    const path = tempLogPath()
    configureHallStreamLog({ filePath: path })
    appendHallLine({ text: 'Authorization: Bearer abc.def token=super-secret sk-live12345678 ' + '正文'.repeat(150) })
    const raw = readFileSync(path, 'utf8')
    expect(raw).not.toContain('abc.def')
    expect(raw).not.toContain('super-secret')
    expect(raw).not.toContain('sk-live12345678')
    const stored = JSON.parse(raw.trim()) as { text: string }
    expect(stored.text.length).toBeLessThanOrEqual(HALL_STREAM_TEXT_LIMIT)
    expect(stored.text.endsWith('…')).toBe(true)
    expect(raw).toContain('[redacted]')
    expect(raw.length).toBeLessThan(HALL_STREAM_TEXT_LIMIT * 4)
  })

  it('连写 101 条：读口按页只给最近 100 条，seq 从 1 自增', () => {
    configureHallStreamLog({ filePath: tempLogPath() })
    for (let index = 1; index <= 101; index += 1) {
      expect(appendHallLine({ text: `line-${index}` }).seq).toBe(index)
    }
    const lines = readHallLines()
    expect(lines).toHaveLength(HALL_STREAM_LIMIT)
    expect(lines[0]!.seq).toBe(2)
    expect(lines.at(-1)!.seq).toBe(101)
  })

  it('重启后读回最近 24h 已落盘行，seq 接着旧最大号继续（不撞号）', () => {
    const path = tempLogPath()
    configureHallStreamLog({ filePath: path })
    appendHallLine({ text: 'before restart' })
    resetHallStreamForTests()
    configureHallStreamLog({ filePath: path })
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]!.text).toBe('before restart')
    expect(appendHallLine({ text: 'after restart' }).seq).toBe(2)
  })

  it('两级保留：例行行 24h 清掉，业务行 7 天内保留', () => {
    const path = tempLogPath()
    mkdirSync(join(path, '..'), { recursive: true })
    const now = Date.parse('2026-12-25T12:00:00.000Z')
    const oldRoutine = { seq: 1, at: new Date(now - HALL_STREAM_RETENTION_MS - 1000).toISOString(), text: 'old-routine', routine: true }
    const oldBusiness = { seq: 2, at: new Date(now - HALL_STREAM_RETENTION_MS - 1000).toISOString(), text: 'old-business' }
    const fresh = { seq: 3, at: new Date(now - 60_000).toISOString(), text: 'fresh' }
    writeFileSync(path, `${JSON.stringify(oldRoutine)}\n${JSON.stringify(oldBusiness)}\n${JSON.stringify(fresh)}\n`, 'utf8')
    configureHallStreamLog({ filePath: path, now: () => now })
    expect(readHallLines().map((line) => line.text)).toEqual(['old-business', 'fresh'])
    const after = readFileSync(path, 'utf8')
    expect(after).not.toContain('"old-routine"')
    expect(after).toContain('"old-business"')
    expect(after).toContain('"fresh"')
  })

  it('业务行超过 7 天清掉；两级上限：业务 5000 / 例行 500（最旧先删，seq 仍连续）', () => {
    const path = tempLogPath()
    mkdirSync(join(path, '..'), { recursive: true })
    const now = Date.parse('2026-12-25T12:00:00.000Z')
    const oldBusiness = { seq: 1, at: new Date(now - HALL_STREAM_BUSINESS_RETENTION_MS - 1000).toISOString(), text: 'too-old' }
    const rows: string[] = [JSON.stringify(oldBusiness)]
    for (let index = 1; index <= HALL_STREAM_BUSINESS_MAX_LINES + 3; index += 1) {
      rows.push(JSON.stringify({ seq: index + 1, at: new Date(now - 60_000).toISOString(), text: `b-${index}` }))
    }
    for (let index = 1; index <= HALL_STREAM_ROUTINE_MAX_LINES + 3; index += 1) {
      rows.push(JSON.stringify({ seq: HALL_STREAM_BUSINESS_MAX_LINES + 4 + index, at: new Date(now - 60_000).toISOString(), text: `r-${index}`, routine: true }))
    }
    writeFileSync(path, `${rows.join('\n')}\n`, 'utf8')
    configureHallStreamLog({ filePath: path, now: () => now })
    const all = readHallStreamPage({ limit: 100 })
    expect(all.lines.at(-1)?.text).toBe(`r-${HALL_STREAM_ROUTINE_MAX_LINES + 3}`)
    // 重写后的文件只保留两级上限内行。
    const kept = readFileSync(path, 'utf8').trim().split('\n')
    expect(kept).toHaveLength(HALL_STREAM_BUSINESS_MAX_LINES + HALL_STREAM_ROUTINE_MAX_LINES)
    const keptTexts = kept.map((row) => String((JSON.parse(row) as { text: string }).text))
    expect(keptTexts).not.toContain('too-old')
    expect(keptTexts).not.toContain('b-1')
    expect(keptTexts).not.toContain('r-1')
    expect(keptTexts).toContain(`b-${HALL_STREAM_BUSINESS_MAX_LINES + 3}`)
  })

  it('写入时也清掉超期例行行：文件不无限增长', () => {
    const path = tempLogPath()
    mkdirSync(join(path, '..'), { recursive: true })
    let now = Date.parse('2026-12-25T12:00:00.000Z')
    const old = { seq: 1, at: new Date(now - HALL_STREAM_RETENTION_MS - 1000).toISOString(), text: 'old', routine: true }
    writeFileSync(path, `${JSON.stringify(old)}\n`, 'utf8')
    configureHallStreamLog({ filePath: path, now: () => now })
    now += 1000
    appendHallLine({ text: 'new' })
    const after = readFileSync(path, 'utf8')
    expect(after).not.toContain('"old"')
    expect(after).toContain('"new"')
    expect(readHallLines().map((line) => line.text)).toEqual(['new'])
  })

  it('读失败与空分开：路径不可读时抛错（不伪装成空）', () => {
    const path = tempLogPath()
    mkdirSync(path, { recursive: true })
    configureHallStreamLog({ filePath: path, log: () => undefined })
    expect(() => readHallStreamPage()).toThrow()
    expect(() => readHallLines()).toThrow()
  })

  it('写失败不阻塞主流程：只记具名日志，内存行仍返回', () => {
    const logs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = []
    const dir = mkdtempSync(join(tmpdir(), 'hall-stream-ro-'))
    temps.push(dir)
    chmodSync(dir, 0o555)
    configureHallStreamLog({
      filePath: join(dir, 'zodiac-bus.log'),
      log: (level, event, fields) => logs.push({ level, event, fields })
    })
    const line = appendHallLine({ text: 'still works' })
    expect(line.text).toBe('still works')
    expect(logs.some((entry) => entry.event === 'hall-stream-write-failed')).toBe(true)
    expect(readHallLines().map((entry) => entry.text)).toEqual(['still works'])
  })

  it('文件中间夹坏行：读抛错；后续写入不重号、不覆盖原文件（裁剪路径也不动）', () => {
    const path = tempLogPath()
    mkdirSync(join(path, '..'), { recursive: true })
    const now = Date.parse('2026-12-25T12:00:00.000Z')
    const oldBusiness = {
      seq: 1, at: new Date(now - HALL_STREAM_BUSINESS_RETENTION_MS - 1000).toISOString(), text: 'old'
    }
    const good = { seq: 3, at: new Date(now - 60_000).toISOString(), text: 'good' }
    const raw = `${JSON.stringify(oldBusiness)}\n{broken\n${JSON.stringify(good)}\n`
    writeFileSync(path, raw, 'utf8')
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    configureHallStreamLog({
      filePath: path, now: () => now,
      log: (_level, event, fields) => logs.push({ event, fields })
    })
    expect(() => readHallStreamPage()).toThrow()
    const line = appendHallLine({ text: 'new' })
    // 坏行之前的旧业务行已过期、坏行之后还有 seq=3：按所有可解析行算 max，新行不重号。
    expect(line.seq).toBe(4)
    // fail-closed：不裁剪、不重写、不追加，原文件原样保留。
    expect(readFileSync(path, 'utf8')).toBe(raw)
    expect(logs.some((entry) => entry.event === 'hall-stream-write-blocked')).toBe(true)
    expect(() => readHallStreamPage()).toThrow()
  })

  it('分页：初始最近 100 条，beforeSeq 每次向前 100 条，到最早边界停', () => {
    const now = Date.parse('2026-12-25T12:00:00.000Z')
    configureHallStreamLog({ filePath: tempLogPath(), now: () => now })
    for (let index = 1; index <= 250; index += 1) appendHallLine({ text: `line-${index}` })

    const first = readHallStreamPage()
    expect(first.lines).toHaveLength(100)
    expect(first.lines[0]!.seq).toBe(151)
    expect(first.lines.at(-1)!.seq).toBe(250)
    expect(first.hasMoreBefore).toBe(true)
    expect(first.nextBeforeSeq).toBe(151)

    const second = readHallStreamPage({ beforeSeq: first.nextBeforeSeq! })
    expect(second.lines[0]!.seq).toBe(51)
    expect(second.lines.at(-1)!.seq).toBe(150)
    expect(second.nextBeforeSeq).toBe(51)

    const third = readHallStreamPage({ beforeSeq: second.nextBeforeSeq! })
    expect(third.lines[0]!.seq).toBe(1)
    expect(third.lines.at(-1)!.seq).toBe(50)
    expect(third.hasMoreBefore).toBe(false)
    expect(third.nextBeforeSeq).toBeNull()
  })

  it('实时增量：afterSeq 只取更新行，超过 100 条给 nextAfterSeq 继续取，不重不漏', () => {
    configureHallStreamLog({ filePath: tempLogPath() })
    for (let index = 1; index <= 5; index += 1) appendHallLine({ text: `line-${index}` })
    for (let index = 6; index <= 110; index += 1) appendHallLine({ text: `line-${index}` })
    const page1 = readHallStreamPage({ afterSeq: 5 })
    expect(page1.lines[0]!.seq).toBe(6)
    expect(page1.lines).toHaveLength(100)
    expect(page1.hasMoreAfter).toBe(true)
    expect(page1.nextAfterSeq).toBe(105)
    const page2 = readHallStreamPage({ afterSeq: page1.nextAfterSeq! })
    expect(page2.lines.map((line) => line.seq)).toEqual([106, 107, 108, 109, 110])
    expect(page2.hasMoreAfter).toBe(false)
    expect(page2.nextAfterSeq).toBeNull()
  })

  it('重启后仍可分页读回，且 24h 外旧行在重启加载时被裁掉', () => {
    const path = tempLogPath()
    const now = Date.parse('2026-12-25T12:00:00.000Z')
    configureHallStreamLog({ filePath: path, now: () => now })
    for (let index = 1; index <= 150; index += 1) appendHallLine({ text: `line-${index}` })
    resetHallStreamForTests()
    configureHallStreamLog({ filePath: path, now: () => now })
    const first = readHallStreamPage()
    expect(first.lines[0]!.seq).toBe(51)
    expect(first.nextBeforeSeq).toBe(51)
    const older = readHallStreamPage({ beforeSeq: first.nextBeforeSeq! })
    expect(older.lines[0]!.seq).toBe(1)
    expect(older.hasMoreBefore).toBe(false)
  })

  it('推送合并节流：同一批次多条只发一次 `{ maxSeq }`（最新 seq）', async () => {
    expect(HALL_STREAM_COALESCE_MS).toBeGreaterThan(0)
    configureHallStreamLog({ filePath: tempLogPath() })
    appendHallLine({ text: 'a' })
    appendHallLine({ text: 'b' })
    appendHallLine({ text: 'c' })
    expect(events).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, HALL_STREAM_COALESCE_MS + 20))
    expect(events).toEqual([{ event: 'stream', payload: { maxSeq: 3 } satisfies AgentHallStreamPayload }])
    appendHallLine({ text: 'd' })
    await new Promise((resolve) => setTimeout(resolve, HALL_STREAM_COALESCE_MS + 20))
    expect(events).toHaveLength(2)
    expect(events[1]).toEqual({ event: 'stream', payload: { maxSeq: 4 } })
  })

  it('写的一刻脱敏：token / 凭据、本机绝对路径、正文换行与超长都洗掉', () => {
    const raw = [
      'Authorization: Bearer abc.def-123 token=super-secret sk-live12345678',
      '/Users/someone/project/secret.txt C:\\Users\\someone\\file.txt',
      '第一行\n第二行 ' + '正文'.repeat(150)
    ].join(' ')
    const line = appendHallLine({ text: raw })
    expect(line.text).not.toContain('abc.def-123')
    expect(line.text).not.toContain('super-secret')
    expect(line.text).not.toContain('sk-live12345678')
    expect(line.text).not.toContain('/Users/someone')
    expect(line.text).not.toContain('C:\\Users')
    expect(line.text).not.toContain('\n')
    expect(line.text.length).toBeLessThanOrEqual(HALL_STREAM_TEXT_LIMIT)
    expect(line.text).toContain('[redacted]')
    expect(line.text).toContain('[path]')
    expect(sanitizeHallLineText('GET https://example.com/a/b ok')).toBe('GET https://example.com/a/b ok')
  })
})

describe('zsh 流水分段/角色色/采集标记（2026-12-18 最终版）', () => {
  beforeEach(() => configureHallStreamLog({ filePath: tempLogPath() }))

  it('parts / roleColor / routine 原样存；分段拼回原文', () => {
    const line = appendHallLine({
      text: '子鼠 · 行情观察 · 失败',
      parts: [{ kind: 'title', text: '子鼠 · 行情观察 · ' }, { kind: 'failure', text: '失败' }],
      roleColor: 'sky'
    })
    expect(line.roleColor).toBe('sky')
    expect(line.routine).toBeUndefined()
    expect('category' in line).toBe(false)
    expect(line.parts).toEqual([
      { kind: 'title', text: '子鼠 · 行情观察 · ' },
      { kind: 'failure', text: '失败' }
    ])
    const routine = appendHallLine({
      text: '申猴 · 定时采集 · CoinDesk RSS · 完成 · 新增 2 条',
      parts: [{ kind: 'result', text: '申猴 · 定时采集 · CoinDesk RSS · 完成 · 新增 2 条' }],
      routine: true
    })
    expect(routine.routine).toBe(true)
    expect(routine.roleColor).toBeUndefined()
  })

  it('脱敏改过内容就丢 parts 与 roleColor；routine 标记仍保留', () => {
    const dirty = appendHallLine({
      text: 'Bearer abc.def token=super-secret 失败',
      parts: [{ kind: 'result', text: 'Bearer abc.def token=super-secret ' }, { kind: 'failure', text: '失败' }],
      roleColor: 'sky'
    })
    expect(dirty.parts).toBeUndefined()
    expect(dirty.roleColor).toBeUndefined()
    expect(dirty.text).toContain('[redacted]')
    const dirtyRoutine = appendHallLine({
      text: 'Bearer abc.def token=super-secret 失败',
      parts: [{ kind: 'result', text: 'Bearer abc.def token=super-secret 失败' }],
      routine: true
    })
    expect(dirtyRoutine.parts).toBeUndefined()
    expect(dirtyRoutine.routine).toBe(true)
  })

  it('分段拼接与 text 不一致就不带上（渲染层按纯文本不染色）', () => {
    const line = appendHallLine({
      text: '原始整行',
      parts: [{ kind: 'title', text: '别的' }],
      roleColor: 'sky'
    })
    expect(line.parts).toBeUndefined()
    expect(line.roleColor).toBeUndefined()
  })

  it('actorKey 原样存入 HallLine（首页按角色筛选流水的稳定身份）；未给则缺省', () => {
    const line = appendHallLine({ text: 'lead-a 的动作', actorKey: 'lead-a' })
    expect(line.actorKey).toBe('lead-a')
    const plain = appendHallLine({ text: '没有角色' })
    expect(plain.actorKey).toBeUndefined()
    expect(appendHallLine({ text: '空角色', actorKey: '   ' }).actorKey).toBeUndefined()
  })
})

describe('§9.18 角色筛选：actorKeys 服务端过滤后再分页', () => {
  it('actorKeys 只返回集合内角色；beforeSeq/afterSeq 翻页同样带过滤，不因别角色刷屏漏行', () => {
    configureHallStreamLog({ filePath: tempLogPath() })
    for (let index = 1; index <= 30; index += 1) {
      appendHallLine({ text: `snake-${index}`, actorKey: 'zodiac-snake' })
      appendHallLine({ text: `monkey-${index}`, actorKey: 'zodiac-monkey' })
    }
    const page = readHallStreamPage({ actorKeys: ['zodiac-snake'] })
    expect(page.lines).toHaveLength(30)
    expect(page.lines.every((line) => line.actorKey === 'zodiac-snake')).toBe(true)
    const older = readHallStreamPage({ actorKeys: ['zodiac-snake'], beforeSeq: page.lines[0]!.seq })
    expect(older.lines).toHaveLength(0)
    const newer = readHallStreamPage({ actorKeys: ['zodiac-snake'], afterSeq: page.lines[10]!.seq })
    expect(newer.lines.every((line) => line.actorKey === 'zodiac-snake')).toBe(true)
    expect(newer.lines.map((line) => line.seq)).toEqual(page.lines.slice(11).map((line) => line.seq))
    // 多角色集合（lead + 名下小弟）同样服务端过滤。
    appendHallLine({ text: 'canglin-1', actorKey: 'publish-material-canglin' })
    const owner = readHallStreamPage({ actorKeys: ['zodiac-snake', 'publish-material-canglin'] })
    expect(owner.lines.some((line) => line.actorKey === 'zodiac-monkey')).toBe(false)
    expect(owner.lines.some((line) => line.actorKey === 'publish-material-canglin')).toBe(true)
  })

  it('parseHallStreamQuery 校验 actorKeys：非数组/空数组/空串/非字符串 → null', () => {
    expect(parseHallStreamQuery({ actorKeys: ['zodiac-snake'] })).toEqual({ actorKeys: ['zodiac-snake'] })
    expect(parseHallStreamQuery({ actorKeys: [] })).toBeNull()
    expect(parseHallStreamQuery({ actorKeys: 'zodiac-snake' })).toBeNull()
    expect(parseHallStreamQuery({ actorKeys: [''] })).toBeNull()
    expect(parseHallStreamQuery({ actorKeys: [1] })).toBeNull()
  })
})
