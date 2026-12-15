import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  NOTICE_BLOCK_BEGIN,
  WELCOME_NOTICE_ACK_FIELD,
  WELCOME_NOTICE_ENTRY_ID,
  WELCOME_NOTICE_VERSION,
  ensureStartupNoticeAcknowledged
} from './bypassEmbedStartupNotice.ts'

const roots: string[] = []
function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-notice-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const patchPath = (dshHome: string): string => join(dshHome, 'profiles', 'web', 'cordis.patch.yml')

describe('首启说明：把「已看过」预置进它的设置覆盖层', () => {
  it('首次写入：覆盖层里多了 ui-settings-general 的确认版本文本', () => {
    const dshHome = tempHome()
    expect(ensureStartupNoticeAcknowledged({ dshHome })).toBe('written')
    const text = readFileSync(patchPath(dshHome), 'utf8')
    expect(text).toContain(NOTICE_BLOCK_BEGIN)
    expect(text).toContain(`- id: ${WELCOME_NOTICE_ENTRY_ID}`)
    // 它客户端是按「精确版本串相等」判已看过的，所以这里必须逐字一致。
    expect(text).toContain(`${WELCOME_NOTICE_ACK_FIELD}: "${WELCOME_NOTICE_VERSION}"`)
  })

  it('第二次零写入：文件一个字节不变', () => {
    const dshHome = tempHome()
    ensureStartupNoticeAcknowledged({ dshHome })
    const first = readFileSync(patchPath(dshHome), 'utf8')
    expect(ensureStartupNoticeAcknowledged({ dshHome })).toBe('already')
    expect(readFileSync(patchPath(dshHome), 'utf8')).toBe(first)
  })

  it('别的条目原样保留：只在末尾追加我们这一段', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
    const before = [
      '- id: workspace-controller',
      '  config:',
      '    documentsDirectory: /tmp/ws',
      '',
      '# ── 观潮平台能力（MCP；由观潮写入，每次启动更新端口与令牌）──',
      '- insert:',
      "    - id: mcp-macrobay-platform",
      '# ── 观潮平台能力结束 ──',
      ''
    ].join('\n')
    writeFileSync(patchPath(dshHome), before, 'utf8')

    ensureStartupNoticeAcknowledged({ dshHome })
    const text = readFileSync(patchPath(dshHome), 'utf8')
    expect(text.startsWith(before.trimEnd())).toBe(true)
    expect(text).toContain('documentsDirectory: /tmp/ws')
    expect(text).toContain('mcp-macrobay-platform')
    expect(text).toContain(NOTICE_BLOCK_BEGIN)
  })
})

describe('首启说明：用户改过的不覆盖', () => {
  it('覆盖层里已经有这一行的覆盖（他自己或它的设置页写过）→ 我们一个字节不写', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
    const owned = ['- id: ui-settings-general', '  config:', '    welcomeNoticeVersion: "2025-01-01.1"', ''].join('\n')
    writeFileSync(patchPath(dshHome), owned, 'utf8')

    expect(ensureStartupNoticeAcknowledged({ dshHome })).toBe('skipped: entry-owned')
    expect(readFileSync(patchPath(dshHome), 'utf8')).toBe(owned)
  })
})

describe('首启说明：版本串变了就换我们这一块', () => {
  it('我们块里是旧版本 → 换成当前版本，旧串不残留，仍只有一块', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
    const stale = [
      '- id: workspace-controller',
      '  config:',
      '    documentsDirectory: /tmp/ws',
      '',
      NOTICE_BLOCK_BEGIN,
      '- id: ui-settings-general',
      '  config:',
      '    welcomeNoticeVersion: "2020-01-01.0"',
      '# ── 观潮首启说明结束 ──',
      ''
    ].join('\n')
    writeFileSync(patchPath(dshHome), stale, 'utf8')

    expect(ensureStartupNoticeAcknowledged({ dshHome })).toBe('written')
    const text = readFileSync(patchPath(dshHome), 'utf8')
    expect(text).toContain(`"${WELCOME_NOTICE_VERSION}"`)
    expect(text).not.toContain('2020-01-01.0')
    expect(text.split(NOTICE_BLOCK_BEGIN)).toHaveLength(2)
    expect(text).toContain('documentsDirectory: /tmp/ws')
  })
})

describe('首启说明：写不进去要具名', () => {
  it('profiles 被占成文件 → failed: write …（页面不为它起不来）', () => {
    const dshHome = tempHome()
    mkdirSync(dshHome, { recursive: true })
    writeFileSync(join(dshHome, 'profiles'), 'not a directory')
    const result = ensureStartupNoticeAcknowledged({ dshHome })
    expect(result.startsWith('failed: ')).toBe(true)
  })
})
