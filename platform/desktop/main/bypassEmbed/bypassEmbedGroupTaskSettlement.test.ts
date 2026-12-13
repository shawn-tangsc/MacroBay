import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CHIEF_NAME } from './bypassEmbedDsBotNames'
import { watchdogActionOf } from './bypassEmbedGroupTaskSettlement'

/**
 * 兜底那句 @ 的人（2026-12-14 真机）：
 * 写死「@小道童」而应用里叫「小道童一卦」→ 谁都没被唤醒，这条兜底从上线起没生效过。
 */
describe('看门狗兜底：@ 的名字必须来自宿主里的完整显示名', () => {
  it('① 兜底文案用完整显示名，且不出现「@小道童 」这种对不上的名字', () => {
    const action = watchdogActionOf({
      who: '青鳞 · 快讯', stepLabel: '第 3 棒', lastSaid: '', nudges: 3, escalated: false, maxNudges: 3
    })
    expect(action.kind).toBe('escalate')
    const text = action.kind === 'escalate' ? action.text : ''
    expect(text).toContain(`@${CHIEF_NAME}`)
    expect(text).toContain(CHIEF_NAME)
    expect(text).not.toMatch(/@小道童\s/u)
    // 意思不变：去问一下 X、第几棒、已催几次、别代它做。
    expect(text).toContain('去问一下 青鳞 · 快讯')
    expect(text).toContain('第 3 棒')
    expect(text).toContain('已催 3 次')
    expect(text).toContain('别代它做')
  })

  it('② 源码扫描：运行时与结算两个文件里不出现手写人名（小道童 / 白鳞 / 青鳞 / 巳蛇…）', () => {
    const files = ['bypassEmbedGroupTaskRuntime.ts', 'bypassEmbedGroupTaskSettlement.ts']
    const names = ['小道童', '白鳞', '青鳞', '巳蛇', '申猴']
    for (const file of files) {
      const source = readFileSync(join(__dirname, file), 'utf8')
      for (const name of names) {
        expect(source.includes(name), `${file} 里出现手写人名：${name}`).toBe(false)
      }
    }
  })
})
