import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 「舆情提醒」这一整条链已退役（用户 2026-12-13）：评分侧的强度门槛推送撤掉后，这个开关
 * 唯一的作用就是撑那条链，留着就是按了没反应的假开关。这条守卫扫 desktop 全目录，
 * 防止它哪天以一个 hook / 一个客户端 / 一行文案的形式长回来。
 */
const ROOT = join(__dirname, '..', '..')
const RETIRED = /newsPushOutlet|useNewsPushOutletSwitch|push-outlet|rows\.sentimentAlert|test\.sentiment|sentimentSection|outletUnreadable/u

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist') continue
      sourceFiles(path, out)
      continue
    }
    if (/\.(ts|tsx|css)$/u.test(entry)) out.push(path)
  }
  return out
}

describe('旧推送链的界面半边已退役', () => {
  it('desktop 全目录没有 outlet 客户端、hook、菜单入口与该行的文案键', () => {
    const offenders = sourceFiles(ROOT)
      .filter((path) => !path.endsWith('notificationPushOutletRetired.test.ts'))
      .filter((path) => RETIRED.test(readFileSync(path, 'utf8')))
      .map((path) => path.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })
})
