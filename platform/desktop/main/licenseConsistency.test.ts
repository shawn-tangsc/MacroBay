import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 许可证一致性守卫（用户 2026-12-06 拍板：0.5.0 起 AGPL-3.0）。
 *
 * **只查根 `LICENSE` 与 `package.json` 是否一致**，禁止写成「全仓不许出现 MIT」——
 * `build/bypass-dsh/**` 是随包第三方（Apache-2.0 等），那些许可声明必须原样保留；
 * 把全仓扫一遍会把第三方声明判红。
 */
const root = join(__dirname, '..', '..', '..')

describe('许可证：根 LICENSE 与 package.json 一致', () => {
  it('LICENSE 是 AGPL-3.0 官方全文（含 How to Apply 段），并保留版权行', () => {
    const license = readFileSync(join(root, 'LICENSE'), 'utf8')
    expect(license).toContain('GNU AFFERO GENERAL PUBLIC LICENSE')
    expect(license).toContain('Version 3, 19 November 2007')
    // 法律文本不许删段：这一段被删过就会被人「整理」掉
    expect(license).toContain('How to Apply These Terms to Your New Programs')
    expect(license).toContain('Copyright (c) 2026 MacroBay contributors')
  })

  it('package.json 的 license 字段是 AGPL-3.0（与 LICENSE 一致）', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { license?: unknown }
    expect(pkg.license).toBe('AGPL-3.0')
  })
})
