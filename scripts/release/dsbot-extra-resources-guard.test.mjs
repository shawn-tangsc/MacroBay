import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * ds-bot 随包带的配置守卫（2026-12-15 0.5.0 发布红）：
 * extraResources 的来源必须是 `build/bypass-dsh`（整目录），不能直接写 `build/bypass-dsh/ds-bot`——
 * app-builder-lib 的 createFilter 对**来源根目录正下方**的 `node_modules` 永远返回 false，
 * 写成后者时 `ds-bot/node_modules` 会被整棵丢掉，包里只剩 package.json，苹果两个作业就红在
 * 「Assert the packaged app carries ds-bot」。
 */

const repo = process.cwd()
const yml = readFileSync(join(repo, 'electron-builder.yml'), 'utf8')
const release = readFileSync(join(repo, '.github/workflows/release.yml'), 'utf8')

describe('ds-bot extraResources', () => {
  it('copies the parent directory, so the vendored node_modules sits on a nested path', () => {
    expect(yml).toMatch(/- from: build\/bypass-dsh\n\s+to: bypass-dsh\n/u)
    expect(yml).not.toMatch(/- from: build\/bypass-dsh\/ds-bot/u)
  })

  it('keeps the release assertions on the packaged path that nesting produces', () => {
    expect(release).toContain('Contents/Resources/bypass-dsh/ds-bot/node_modules/ds-bot/package.json')
    expect(release).toContain('win-unpacked/resources/bypass-dsh/ds-bot/node_modules/ds-bot/package.json')
  })
})
