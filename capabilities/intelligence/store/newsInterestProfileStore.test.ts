import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  EMPTY_NEWS_INTEREST_PROFILE,
  NewsInterestProfileReadError,
  createNewsInterestProfileStore,
  isNewsInterestProfileActive,
  newsInterestProfilePolicy,
  normalizeInterestThreshold,
  normalizeInterestTopics
} from './newsInterestProfileStore'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('normalizeInterestTopics（一行一个方向：拆行/trim/去重/上限）', () => {
  it('按行拆、trim、去空、去重保序', () => {
    expect(normalizeInterestTopics(' BTC \n\nETF\nBTC\n  美联储  ')).toEqual(['BTC', 'ETF', '美联储'])
  })

  it('最多 20 个方向、合计最多 500 字符', () => {
    const twentyOne = Array.from({ length: 21 }, (_, index) => `方向${index}`)
    expect(normalizeInterestTopics(twentyOne)).toHaveLength(newsInterestProfilePolicy.maxTopics)
    const long = Array.from({ length: 10 }, (_, index) => `${index}`.repeat(60))
    const topics = normalizeInterestTopics(long)
    expect(topics.join('').length).toBeLessThanOrEqual(newsInterestProfilePolicy.maxChars)
  })

  it('门槛只认 1–10 整数，否则默认 5', () => {
    expect(normalizeInterestThreshold(1)).toBe(1)
    expect(normalizeInterestThreshold(10)).toBe(10)
    expect(normalizeInterestThreshold(0)).toBe(5)
    expect(normalizeInterestThreshold(11)).toBe(5)
    expect(normalizeInterestThreshold(5.5)).toBe(5)
    expect(normalizeInterestThreshold('7')).toBe(5)
  })
})

describe('newsInterestProfileStore：默认空 = 功能关；清空即关闭', () => {
  it('读不到/缺省 → 空画像且不启用（与现状字节一致）', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mi-interest-'))
    folders.push(folder)
    const store = createNewsInterestProfileStore(join(folder, 'profile.json'))
    expect(store.read()).toEqual(EMPTY_NEWS_INTEREST_PROFILE)
    expect(isNewsInterestProfileActive(store.read())).toBe(false)
    expect(isNewsInterestProfileActive(undefined)).toBe(false)
  })

  it('保存/读回；清空 topics 即 enabled=false（不设单独开关）', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mi-interest-'))
    folders.push(folder)
    const store = createNewsInterestProfileStore(join(folder, 'profile.json'), { now: () => '2026-12-25T02:00:00.000Z' })
    const saved = store.save({ topics: 'BTC 现货 ETF\n美联储', threshold: 7 })
    expect(saved).toMatchObject({ topics: ['BTC 现货 ETF', '美联储'], threshold: 7, enabled: true })
    expect(store.read()).toMatchObject({ topics: ['BTC 现货 ETF', '美联储'], threshold: 7, enabled: true, updatedAt: '2026-12-25T02:00:00.000Z' })
    expect(isNewsInterestProfileActive(store.read())).toBe(true)
    const cleared = store.save({ topics: '', threshold: 7 })
    expect(cleared.enabled).toBe(false)
    expect(isNewsInterestProfileActive(cleared)).toBe(false)
  })

  it('文件不存在 = missing（空画像，可新建）；不是读取失败', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mi-interest-'))
    folders.push(folder)
    const file = join(folder, 'profile.json')
    const store = createNewsInterestProfileStore(file)
    expect(store.readResult()).toEqual({ state: 'missing' })
    expect(store.read()).toEqual(EMPTY_NEWS_INTEREST_PROFILE)
    expect(store.save({ topics: 'BTC', threshold: 5 })).toMatchObject({ topics: ['BTC'], threshold: 5, enabled: true })
    expect(store.readResult()).toMatchObject({ state: 'ok' })
  })

  it('坏 JSON：readResult=error、read() 抛错不吞；save() 拒绝覆盖原文件', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mi-interest-'))
    folders.push(folder)
    const file = join(folder, 'profile.json')
    const corrupted = '{"schemaVersion":1,'
    writeFileSync(file, corrupted, 'utf8')
    const store = createNewsInterestProfileStore(file, { now: () => '2026-12-25T03:00:00.000Z' })
    expect(store.readResult()).toMatchObject({ state: 'error', reason: 'invalid-json' })
    expect(() => store.read()).toThrow(NewsInterestProfileReadError)
    expect(() => store.read()).toThrow(/invalid-json/u)
    expect(() => store.save({ topics: 'BTC', threshold: 5 })).toThrow(NewsInterestProfileReadError)
    expect(readFileSync(file, 'utf8')).toBe(corrupted)
  })

  it('存在但不可读（路径被目录占用）：readResult=error:unreadable；save() 也先报错', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mi-interest-'))
    folders.push(folder)
    const file = join(folder, 'profile.json')
    mkdirSync(file)
    const store = createNewsInterestProfileStore(file)
    expect(store.readResult()).toMatchObject({ state: 'error', reason: 'unreadable' })
    expect(() => store.read()).toThrow(NewsInterestProfileReadError)
    expect(() => store.save({ topics: 'BTC', threshold: 5 })).toThrow(/unreadable/u)
  })

  it('形状不符 / 版本不支持：都是 error，不是空画像', () => {
    const folder = mkdtempSync(join(tmpdir(), 'mi-interest-'))
    folders.push(folder)
    const file = join(folder, 'profile.json')
    const store = createNewsInterestProfileStore(file)
    writeFileSync(file, JSON.stringify({ schemaVersion: 1, topics: 'BTC', threshold: 5, updatedAt: 'x' }), 'utf8')
    expect(store.readResult()).toMatchObject({ state: 'error', reason: 'invalid-shape' })
    writeFileSync(file, JSON.stringify({ schemaVersion: 2, topics: ['BTC'], threshold: 5, updatedAt: 'x' }), 'utf8')
    expect(store.readResult()).toMatchObject({ state: 'error', reason: 'unsupported-schema' })
    writeFileSync(file, JSON.stringify({ topics: ['BTC'], threshold: 5, updatedAt: 'x' }), 'utf8')
    expect(store.readResult()).toMatchObject({ state: 'error', reason: 'invalid-shape' })
  })
})
