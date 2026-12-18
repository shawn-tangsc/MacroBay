/**
 * zsh 监听帧（§9.5）：纯内存环形缓冲、上限 100 丢最旧、进程内 seq 从 1、退出即空；
 * 写入口只在 appendHallLine 里做一次脱敏与截断；推送合并节流；不落库不建表不迁移；
 * 常量与 workLogPolicy 互不引用。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerAgentHallEventSender, type AgentHallStreamPayload } from './events'
import {
  HALL_STREAM_COALESCE_MS,
  HALL_STREAM_LIMIT,
  HALL_STREAM_TEXT_LIMIT,
  appendHallLine,
  readHallLines,
  resetHallStreamForTests,
  sanitizeHallLineText
} from './hallStreamLog'

const REPO_ROOT = join(import.meta.dirname, '../../..')

const events: Array<{ event: string; payload: unknown }> = []

beforeEach(() => {
  resetHallStreamForTests()
  events.length = 0
  registerAgentHallEventSender((event, payload) => events.push({ event, payload }))
})

afterEach(() => {
  registerAgentHallEventSender(undefined)
  resetHallStreamForTests()
})

describe('zsh 内存流水（§9.5）', () => {
  it('连写 101 条只留最近 100 条：最旧不在、seq 进程内从 1 自增', () => {
    expect(HALL_STREAM_LIMIT).toBe(100)
    for (let index = 1; index <= 101; index += 1) {
      const line = appendHallLine({ category: 'analysis', text: `line-${index}` })
      expect(line.seq).toBe(index)
      expect(Number.isFinite(Date.parse(line.at))).toBe(true)
    }
    const lines = readHallLines()
    expect(lines).toHaveLength(100)
    expect(lines[0]!.seq).toBe(2)
    expect(lines[0]!.text).toBe('line-2')
    expect(lines.at(-1)!.seq).toBe(101)
    expect(lines.some((line) => line.seq === 1)).toBe(false)
    expect(lines.map((line) => line.seq)).toEqual(Array.from({ length: 100 }, (_, i) => i + 2))
  })

  it('重启（新模块实例）缓冲为空、seq 从 1 重来', async () => {
    appendHallLine({ category: 'other', text: 'before restart' })
    expect(readHallLines()).toHaveLength(1)
    vi.resetModules()
    const fresh = await import('./hallStreamLog')
    expect(fresh.readHallLines()).toEqual([])
    expect(fresh.appendHallLine({ category: 'collect', text: 'after restart' }).seq).toBe(1)
    expect(fresh.readHallLines()).toHaveLength(1)
    fresh.resetHallStreamForTests()
  })

  it('写的一刻脱敏：token / 凭据、本机绝对路径、正文换行与超长都洗掉', () => {
    const raw = [
      'Authorization: Bearer abc.def-123 token=super-secret sk-live12345678',
      '/Users/someone/project/secret.txt C:\\Users\\someone\\file.txt',
      '第一行\n第二行 ' + '正文'.repeat(150)
    ].join(' ')
    const line = appendHallLine({ category: 'other', text: raw })
    expect(line.text).not.toContain('abc.def-123')
    expect(line.text).not.toContain('super-secret')
    expect(line.text).not.toContain('sk-live12345678')
    expect(line.text).not.toContain('/Users/someone')
    expect(line.text).not.toContain('C:\\Users')
    expect(line.text).not.toContain('\n')
    expect(line.text.length).toBeLessThanOrEqual(HALL_STREAM_TEXT_LIMIT)
    expect(line.text).toContain('[redacted]')
    expect(line.text).toContain('[path]')
    // URL 里的 `//` 不是本机路径：不误伤。
    expect(sanitizeHallLineText('GET https://example.com/a/b ok')).toBe('GET https://example.com/a/b ok')
  })

  it('推送合并节流：同一批次多条只发一次 `{ maxSeq }`（最新 seq）', async () => {
    expect(HALL_STREAM_COALESCE_MS).toBeGreaterThan(0)
    appendHallLine({ category: 'analysis', text: 'a' })
    appendHallLine({ category: 'analysis', text: 'b' })
    appendHallLine({ category: 'collect', text: 'c' })
    expect(events).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, HALL_STREAM_COALESCE_MS + 20))
    expect(events).toEqual([{ event: 'stream', payload: { maxSeq: 3 } satisfies AgentHallStreamPayload }])
    appendHallLine({ category: 'channel', text: 'd' })
    await new Promise((resolve) => setTimeout(resolve, HALL_STREAM_COALESCE_MS + 20))
    expect(events).toHaveLength(2)
    expect(events[1]).toEqual({ event: 'stream', payload: { maxSeq: 4 } })
  })

  it('不落库、不建表、不迁移：实现源码没有文件/SQLite 访问，全仓搜不到 hall_stream 表或流水文件', () => {
    const source = readFileSync(join(import.meta.dirname, 'hallStreamLog.ts'), 'utf8')
    for (const forbidden of ['node:fs', 'node:sqlite', 'writeFile', 'readFile', 'DatabaseSync', 'localStorage', 'CREATE TABLE']) {
      expect(source, `流水实现不许出现 ${forbidden}`).not.toContain(forbidden)
    }

    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.(ts|tsx|mts|cts|json)$/u.test(entry)) {
          const rel = relative(REPO_ROOT, full)
          if (rel.endsWith('runtime/hallStreamLog.test.ts')) continue
          const text = readFileSync(full, 'utf8')
          if (/hall_stream|[Cc]reateTable.*hall|hall.*[Cc]reateTable/u.test(text)) offenders.push(rel)
        }
      }
    }
    for (const dir of ['platform', 'apps', 'products']) walk(join(REPO_ROOT, dir))
    expect(offenders).toEqual([])

    const streamFiles: string[] = []
    const findFiles = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) findFiles(full)
        else if (/hallStream[^/]*\.(ts|tsx)$/u.test(entry)) streamFiles.push(relative(REPO_ROOT, full))
      }
    }
    for (const dir of ['platform', 'apps', 'products']) findFiles(join(REPO_ROOT, dir))
    expect(streamFiles.sort()).toEqual([
      'platform/agent-hall/runtime/hallStreamLog.test.ts',
      'platform/agent-hall/runtime/hallStreamLog.ts'
    ])
  })

  it('与 workLogPolicy 互不引用：两边源码互不出现对方常量/模块', () => {
    const stripComments = (source: string): string =>
      source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
    const streamSource = stripComments(readFileSync(join(import.meta.dirname, 'hallStreamLog.ts'), 'utf8'))
    expect(streamSource).not.toContain('workLogPolicy')
    expect(streamSource).not.toContain("contracts/workLog")
    const policySource = stripComments(readFileSync(join(import.meta.dirname, '../contracts/workLog.ts'), 'utf8'))
    expect(policySource).not.toContain('hallStream')
    expect(policySource).not.toContain('HALL_STREAM')
  })
})

describe('zsh 流水类别与分段（2026-12-18 界面设计口径）', () => {
  it('类别原样存；分段拼回原文时保留，脱敏改过内容就丢弃分段', () => {
    const line = appendHallLine({
      category: 'analysis',
      text: '子鼠 · 行情观察 · 失败',
      segments: [{ text: '子鼠 · 行情观察 · ' }, { text: '失败', danger: true }]
    })
    expect(line.category).toBe('analysis')
    expect(line.segments).toEqual([
      { text: '子鼠 · 行情观察 · ' },
      { text: '失败', danger: true }
    ])
    const dirty = appendHallLine({
      category: 'analysis',
      text: 'Bearer abc.def token=super-secret 失败',
      segments: [{ text: 'Bearer abc.def token=super-secret ' }, { text: '失败', danger: true }]
    })
    expect(dirty.segments).toBeUndefined()
    expect(dirty.text).toContain('[redacted]')
  })

  it('分段拼接与 text 不一致就不带上（渲染层按纯文本不染色）', () => {
    const line = appendHallLine({
      category: 'analysis',
      text: '原始整行',
      segments: [{ text: '别的', danger: true }]
    })
    expect(line.segments).toBeUndefined()
  })
})
