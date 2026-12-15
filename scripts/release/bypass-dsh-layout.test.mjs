import { describe, expect, it } from 'vitest'

import {
  DSH_PINNED_VERSION,
  NODE_RUNTIME_VERSION,
  dshAppBootRelative,
  dshEntryRelative,
  expectedDigest,
  nodeArchiveFile,
  nodeArchiveMembers,
  nodeArchiveRoot,
  nodeArchiveUrl,
  nodeExecutableName,
  nodeShasumsUrl,
  parseNodeVersion,
  parseShasums,
  resolveDshVersion,
  satisfiesEngine,
  stagedNodeBinaryRelative
} from './bypass-dsh-layout.mjs'

/**
 * 旁路布局与取 Node 的判据。每条都对得上一次真实事故：
 *  - `node/bin/node` 少一个 `.exe`（Windows 静默找不到可执行文件）；
 *  - 随包 Node 是 24.17.0 而 dsh 要 `^24.22.3`（Electron 内置的那份就是这么被拒的）；
 *  - 压缩包没校验（下载半截、清单里没这条也照样用）。
 */

describe('安装包里的落点', () => {
  it('Windows 的可执行文件是 node.exe，其它平台是 node', () => {
    expect(nodeExecutableName('win32')).toBe('node.exe')
    expect(nodeExecutableName('darwin')).toBe('node')
    expect(nodeExecutableName('linux')).toBe('node')
    expect(stagedNodeBinaryRelative('darwin')).toBe('node/bin/node')
    expect(stagedNodeBinaryRelative('win32')).toBe('node/bin/node.exe')
  })

  it('dsh 入口与嵌套依赖证据的路径与运行时读到的一致（npm 布局）', () => {
    expect(dshEntryRelative()).toBe('dsh/node_modules/@deepseek-ai/dsh/lib/bin.js')
    expect(dshAppBootRelative()).toBe(
      'dsh/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-app-boot'
    )
  })
})

describe('官方 Node 发行版', () => {
  const arm = { version: NODE_RUNTIME_VERSION, platform: 'darwin', arch: 'arm64' }
  const win = { version: NODE_RUNTIME_VERSION, platform: 'win32', arch: 'x64' }

  it('按目标平台/架构取文件名与 URL', () => {
    expect(nodeArchiveFile(arm)).toBe(`node-v${NODE_RUNTIME_VERSION}-darwin-arm64.tar.gz`)
    expect(nodeArchiveFile(win)).toBe(`node-v${NODE_RUNTIME_VERSION}-win-x64.zip`)
    expect(nodeArchiveUrl(arm)).toBe(
      `https://nodejs.org/dist/v${NODE_RUNTIME_VERSION}/node-v${NODE_RUNTIME_VERSION}-darwin-arm64.tar.gz`
    )
    expect(nodeShasumsUrl(arm)).toBe(`https://nodejs.org/dist/v${NODE_RUNTIME_VERSION}/SHASUMS256.txt`)
  })

  it('压缩包里取哪两个成员：可执行文件 + LICENSE', () => {
    const darwin = nodeArchiveMembers(arm)
    expect(darwin.binary).toBe(`${nodeArchiveRoot(arm)}/bin/node`)
    expect(darwin.license).toBe(`${nodeArchiveRoot(arm)}/LICENSE`)
    const windows = nodeArchiveMembers(win)
    expect(windows.binary).toBe(`${nodeArchiveRoot(win)}/node.exe`)
    expect(windows.license).toBe(`${nodeArchiveRoot(win)}/LICENSE`)
  })

  it('不支持的平台直接失败，不猜一个近似的发行版', () => {
    expect(() => nodeArchiveFile({ version: NODE_RUNTIME_VERSION, platform: 'aix', arch: 'ppc64' })).toThrow()
  })
})

describe('SHA-256 清单', () => {
  const hash = 'a'.repeat(64)
  const other = 'b'.repeat(64)

  it('认 <hash>  <文件名>，兼容 `*文件名` 与 CRLF', () => {
    const text = `${hash}  node-v24.24.0-darwin-arm64.tar.gz\r\n${other} *node-v24.24.0-win-x64.zip\r\n`
    const entries = parseShasums(text)
    expect(entries.get('node-v24.24.0-darwin-arm64.tar.gz')).toBe(hash)
    expect(entries.get('node-v24.24.0-win-x64.zip')).toBe(other)
  })

  it('清单里没有这一条 = 失败（不是跳过校验）', () => {
    expect(() => expectedDigest(`${hash}  something-else.tar.gz`, 'node-v24.24.0-darwin-arm64.tar.gz')).toThrow(
      /没有 node-v24\.24\.0-darwin-arm64\.tar\.gz/u
    )
  })

  it('同一条目两个不同哈希 = 清单坏了，不许取第一条了事', () => {
    const text = `${hash}  a.tar.gz\n${other}  a.tar.gz\n`
    expect(() => parseShasums(text)).toThrow()
  })
})

describe('Node 版本与 dsh engines', () => {
  it('读得出版本，读不出就是 null', () => {
    expect(parseNodeVersion('v24.24.0')).toEqual({ major: 24, minor: 24, patch: 0 })
    expect(parseNodeVersion('24.22.3')).toEqual({ major: 24, minor: 22, patch: 3 })
    expect(parseNodeVersion('nonsense')).toBeNull()
    expect(parseNodeVersion('')).toBeNull()
  })

  it('dsh 0.3.0-rc.2 的 engines：24.24 过，24.17 必须红（Electron 内置那份就是被这样拒的）', () => {
    const range = '^24.22.3 || >=26.13.1'
    expect(satisfiesEngine(range, parseNodeVersion('24.24.0'))).toBe(true)
    expect(satisfiesEngine(range, parseNodeVersion('24.22.3'))).toBe(true)
    expect(satisfiesEngine(range, parseNodeVersion('24.17.0'))).toBe(false)
    expect(satisfiesEngine(range, parseNodeVersion('25.1.0'))).toBe(false)
    expect(satisfiesEngine(range, parseNodeVersion('26.13.1'))).toBe(true)
    expect(satisfiesEngine(range, parseNodeVersion('26.13.0'))).toBe(false)
  })

  it('旧写法 >=24.9 仍然认', () => {
    expect(satisfiesEngine('>=24.9', parseNodeVersion('24.9.0'))).toBe(true)
    expect(satisfiesEngine('>=24.9', parseNodeVersion('24.8.9'))).toBe(false)
  })

  it('认不出的区间写法要抛（宁可红一次，也不猜着放行）', () => {
    expect(() => satisfiesEngine('~24.22.0', parseNodeVersion('24.24.0'))).toThrow(/engines 区间/u)
  })
})

describe('随包 dsh 的版本钉死', () => {
  it('不带参数时就是钉住的那一版，而且是一个精确版本', () => {
    expect(resolveDshVersion()).toBe(DSH_PINNED_VERSION)
    expect(DSH_PINNED_VERSION).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u)
  })

  it('latest / 区间 / 分支一律拒绝：同一个 tag 两次构建必须装同一版', () => {
    expect(() => resolveDshVersion('latest')).toThrow(/精确版本/u)
    expect(() => resolveDshVersion('^0.3.0')).toThrow(/精确版本/u)
    expect(() => resolveDshVersion('main')).toThrow(/精确版本/u)
  })

  it('显式给一个精确版本仍然可以（本地对比试验用）', () => {
    expect(resolveDshVersion('0.2.3-alpha.4')).toBe('0.2.3-alpha.4')
  })
})
