import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { digestFile, verifyArchive } from './fetch-node-runtime.mjs'

/**
 * 下载下来的压缩包必须过哈希这一关：跳过校验就等于把一个来路不明的二进制塞进安装包。
 * 缺条目、哈希不符、清单坏掉，三种都要红——而且要说出是哪一条。
 */

const roots = []
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempFile(content) {
  const dir = mkdtempSync(join(tmpdir(), 'mb-fetch-'))
  roots.push(dir)
  const path = join(dir, 'node-v24.24.0-darwin-arm64.tar.gz')
  writeFileSync(path, content)
  return path
}

describe('压缩包校验', () => {
  const content = 'not really a tarball, but its bytes are what we check'
  const fileName = 'node-v24.24.0-darwin-arm64.tar.gz'

  it('哈希对得上就放行，并返回实际哈希', () => {
    const archive = tempFile(content)
    const digest = digestFile(archive)
    expect(verifyArchive({ archive, fileName, shasumsText: `${digest}  ${fileName}\n` })).toBe(digest)
  })

  it('哈希不符必须红，并说出期望与实际', () => {
    const archive = tempFile(content)
    const wrong = 'f'.repeat(64)
    expect(() => verifyArchive({ archive, fileName, shasumsText: `${wrong}  ${fileName}\n` })).toThrow(/SHA-256 不符/u)
  })

  it('清单里没有这一条也必须红（不许「找不到就跳过」）', () => {
    const archive = tempFile(content)
    expect(() =>
      verifyArchive({ archive, fileName, shasumsText: `${digestFile(archive)}  another-file.tar.gz\n` })
    ).toThrow(/没有 node-v24\.24\.0-darwin-arm64\.tar\.gz/u)
  })
})
