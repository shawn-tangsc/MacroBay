/**
 * X 博主白名单文件存储（r58 / 架构设计 §2.2，2026-12-27）。
 *
 * 独立 JSON：`{ schemaVersion: 1, accounts: [...], updatedAt }`；文件不存在 = missing（调用方用
 * entries 默认 8）；存在但读/解析/形状/版本失败 = error（绝不回落默认、不覆盖坏文件）。
 * 损坏文件按 `*.corrupt-<timestamp>` 留证；保存先读（error 拒绝覆盖）、整份校验、temp+rename 原子写、
 * 写后读回复核；保存失败抛具名错误，旧文件保持不变。无备份/审计系统、不建表/列。
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  normalizeXBloggerWhitelistAccounts,
  xBloggerWhitelistPolicy,
  XBloggerWhitelistError,
  type XBloggerWhitelistAccount,
  type XBloggerWhitelistReadResult,
  type XBloggerWhitelistSaveResult
} from '../contracts/xBloggerWhitelist'

export type XBloggerWhitelistStore = Readonly<{
  readResult: () => XBloggerWhitelistReadResult
  save: (input: Readonly<{ accounts: readonly unknown[] }>) => XBloggerWhitelistSaveResult
}>

type ParsedWhitelist =
  | Readonly<{ ok: true; accounts: readonly XBloggerWhitelistAccount[]; updatedAt: string }>
  | Readonly<{ ok: false; reason: 'invalid-shape' | 'unsupported-schema' }>

function parseStored(raw: unknown): ParsedWhitelist {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'invalid-shape' }
  const record = raw as Record<string, unknown>
  if (typeof record.schemaVersion !== 'number' || !Number.isInteger(record.schemaVersion)) {
    return { ok: false, reason: 'invalid-shape' }
  }
  if (record.schemaVersion !== xBloggerWhitelistPolicy.schemaVersion) return { ok: false, reason: 'unsupported-schema' }
  if (typeof record.updatedAt !== 'string') return { ok: false, reason: 'invalid-shape' }
  try {
    const accounts = normalizeXBloggerWhitelistAccounts(record.accounts)
    return { ok: true, accounts, updatedAt: record.updatedAt }
  } catch {
    return { ok: false, reason: 'invalid-shape' }
  }
}

function quarantineEvidence(filePath: string, raw: string): void {
  try {
    writeFileSync(`${filePath}.corrupt-${Date.now()}`, raw, 'utf8')
  } catch {
    /* 留证失败不阻断错误返回；坏文件仍按 error 处理 */
  }
}

export function createXBloggerWhitelistStore(
  filePath: string,
  options: Readonly<{ now?: () => string }> = {}
): XBloggerWhitelistStore {
  const clock = options.now ?? (() => new Date().toISOString())

  const readResult = (): XBloggerWhitelistReadResult => {
    let raw: string
    try {
      raw = readFileSync(filePath, 'utf8')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code === 'ENOENT') return Object.freeze({ state: 'missing' })
      return Object.freeze({
        state: 'error',
        reason: 'unreadable',
        ...(error instanceof Error ? { detail: error.message } : {})
      })
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw) as unknown
    } catch (error) {
      quarantineEvidence(filePath, raw)
      return Object.freeze({
        state: 'error',
        reason: 'invalid-json',
        ...(error instanceof Error ? { detail: error.message } : {})
      })
    }
    const checked = parseStored(parsed)
    if (!checked.ok) {
      quarantineEvidence(filePath, raw)
      return Object.freeze({ state: 'error', reason: checked.reason })
    }
    return Object.freeze({ state: 'ok', accounts: checked.accounts, updatedAt: checked.updatedAt })
  }

  const save: XBloggerWhitelistStore['save'] = (input) => {
    const current = readResult()
    if (current.state === 'error') {
      // 坏文件先报错，不静默重写成用户输入。
      throw new XBloggerWhitelistError('read-failed', current.reason)
    }
    const accounts = normalizeXBloggerWhitelistAccounts(input.accounts)
    const next = Object.freeze({
      schemaVersion: xBloggerWhitelistPolicy.schemaVersion,
      accounts,
      updatedAt: clock()
    })
    const temporary = `${filePath}.tmp-${process.pid}-${Date.now()}`
    try {
      mkdirSync(dirname(filePath), { recursive: true })
      writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
      renameSync(temporary, filePath)
    } catch (error) {
      throw new XBloggerWhitelistError('save-failed', error instanceof Error ? error.message : undefined)
    }
    const readback = readResult()
    if (
      readback.state !== 'ok'
      || readback.updatedAt !== next.updatedAt
      || readback.accounts.length !== accounts.length
      || readback.accounts.some((account, index) => {
        const expected = accounts[index]
        return expected === undefined
          || account.restId !== expected.restId
          || account.handle !== expected.handle
          || account.label !== expected.label
          || account.description !== expected.description
      })
    ) {
      throw new XBloggerWhitelistError('save-verify-failed')
    }
    return Object.freeze({ accounts: readback.accounts, updatedAt: readback.updatedAt })
  }

  return Object.freeze({ readResult, save })
}
