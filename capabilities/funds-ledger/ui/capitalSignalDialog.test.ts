import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const sheet = readFileSync(resolve(process.cwd(), 'capabilities/funds-ledger/ui/capitalSignalDialog.css'), 'utf8')

describe('signal dialog overrides', () => {
  it('keys its dialog overrides on the platform signal-detail class names', () => {
    // 平台 `SignalDetail` 的根类名是 `signal-detail*`；旧 `.mi-signal-detail*` 选择器不再命中，
    // 弹层正文会退回平台默认的边框/内边距/字号和单列布局。
    expect(sheet).not.toContain('.mi-signal-detail')
    expect(sheet).toMatch(/\.mi-capital-signal-dialog__body \.signal-detail \{([^}]*)\}/)
    expect(sheet).toMatch(/\.mi-capital-signal-dialog__body \.signal-detail__group-title/)
    expect(sheet).toMatch(/\.mi-capital-signal-dialog__body \.signal-detail__rows div/)
    expect(sheet).toMatch(/\.mi-capital-signal-dialog__body \.signal-detail__note/)
  })
})
