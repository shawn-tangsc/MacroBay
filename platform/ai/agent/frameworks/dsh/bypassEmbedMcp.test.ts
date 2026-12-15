import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  BYPASS_MCP_CLIENT_ID,
  BYPASS_MCP_SERVER_NAME,
  MCP_CLIENT_BLOCK_BEGIN,
  ensureMcpClientConfig,
  scrubToken
} from './bypassEmbedMcp.ts'

const roots: string[] = []
function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mb-mcp-'))
  roots.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const patchPath = (dshHome: string): string => join(dshHome, 'profiles', 'web', 'cordis.patch.yml')

describe('把观潮的 MCP 端点交给子进程：声明形状', () => {
  it('写成它自己的 mcp-client 声明，并且是顶层追加（insert 不带 id）', () => {
    const dshHome = tempHome()
    expect(ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:53195/mcp', token: 'abc123' })).toBe('written')
    const text = readFileSync(patchPath(dshHome), 'utf8')
    expect(text).toContain(MCP_CLIENT_BLOCK_BEGIN)
    expect(text).toContain('- insert:')
    expect(text).toContain(`- id: ${BYPASS_MCP_CLIENT_ID}`)
    expect(text).toContain("name: '@deepseek-ai/dsh-mcp-client'")
    expect(text).toContain(`serverName: ${BYPASS_MCP_SERVER_NAME}`)
    expect(text).toContain('transport: streamable-http')
    expect(text).toContain('url: "http://127.0.0.1:53195/mcp"')
    expect(text).toContain('Authorization: "Bearer abc123"')
    // 会拖死整个 harness 的那个开关不许出现：我们的服务没了只该少工具，不该让它起不来。
    expect(text).not.toContain('failOnStartupError')
  })

  it('文件里带着令牌，所以权限收到只有本用户可读', () => {
    const dshHome = tempHome()
    ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:1/mcp', token: 'tok' })
    /**
     * Windows 没有 POSIX mode 位（`writeFileSync({mode})` 与 `chmodSync` 在那边都不改权限），
     * 这条 mode 比较只在 POSIX 上有意义；生产那两处 0o600 是给 macOS/Linux 的，不因为 Windows 改掉。
     * Windows 上仍要证明文件写出来了（上面几条用例已按内容断言过，这里再钉一次存在性）。
     */
    if (process.platform === 'win32') expect(existsSync(patchPath(dshHome))).toBe(true)
    else expect(statSync(patchPath(dshHome)).mode & 0o777).toBe(0o600)
  })
})

describe('把观潮的 MCP 端点交给子进程：不碰别人的条目', () => {
  it('已有的行（含预置智能体块）原样保留，只在末尾追加我们这一段', () => {
    const dshHome = tempHome()
    mkdirSync(join(dshHome, 'profiles', 'web'), { recursive: true })
    const before = [
      '- id: workspace-controller',
      '  config:',
      '    documentsDirectory: /tmp/ws',
      '',
      '# ── 观潮内置智能体（由观潮写入；改产品里的角色定义，不要手改这一段）──',
      '- insert:',
      "    - id: preset-chief",
      '      name: "@deepseek-ai/dsh-agent-preset"',
      '# ── 观潮内置智能体结束 ──',
      ''
    ].join('\n')
    writeFileSync(patchPath(dshHome), before, 'utf8')

    ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:5011/mcp', token: 't1' })
    const text = readFileSync(patchPath(dshHome), 'utf8')
    expect(text).toContain('documentsDirectory: /tmp/ws')
    expect(text).toContain('preset-chief')
    expect(text).toContain(MCP_CLIENT_BLOCK_BEGIN)
    // 别人的内容一字节不动
    expect(text.startsWith(before.trimEnd())).toBe(true)
  })
})

describe('把观潮的 MCP 端点交给子进程：端点变了就重写', () => {
  it('同一端点再写一次 → 一个字节不写（unchanged）', () => {
    const dshHome = tempHome()
    ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:5001/mcp', token: 'same' })
    const first = readFileSync(patchPath(dshHome), 'utf8')
    expect(ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:5001/mcp', token: 'same' })).toBe('unchanged')
    expect(readFileSync(patchPath(dshHome), 'utf8')).toBe(first)
  })

  it('新端口新令牌 → 覆盖那一段，旧令牌不残留，且只有一段', () => {
    const dshHome = tempHome()
    ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:5001/mcp', token: 'old-token' })
    expect(ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:5002/mcp', token: 'new-token' })).toBe('written')
    const text = readFileSync(patchPath(dshHome), 'utf8')
    expect(text).toContain('127.0.0.1:5002')
    expect(text).toContain('new-token')
    expect(text).not.toContain('old-token')
    expect(text.split(MCP_CLIENT_BLOCK_BEGIN)).toHaveLength(2)
  })
})

describe('把观潮的 MCP 端点交给子进程：拒绝不可能的输入', () => {
  it('空令牌 → 具名失败，且不写文件', () => {
    const dshHome = tempHome()
    expect(ensureMcpClientConfig({ dshHome, url: 'http://127.0.0.1:5001/mcp', token: '  ' })).toBe('failed: token-missing')
    expect(() => statSync(patchPath(dshHome))).toThrow()
  })

  it('端点不是回环 → 具名失败（这个服务只服务本机）', () => {
    const dshHome = tempHome()
    expect(ensureMcpClientConfig({ dshHome, url: 'http://10.0.0.2:5001/mcp', token: 't' }))
      .toBe('failed: url-not-loopback')
  })
})

describe('落进观潮日志的它的话：先抹令牌', () => {
  it('任何位置出现令牌都被替换', () => {
    expect(scrubToken('connect http://127.0.0.1:1/mcp token=secret-1 fail', 'secret-1'))
      .toBe('connect http://127.0.0.1:1/mcp token=[redacted] fail')
  })

  it('没有令牌就原样返回（不做无意义的替换）', () => {
    expect(scrubToken('plain line', '')).toBe('plain line')
  })
})
