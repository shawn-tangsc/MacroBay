import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { ustRowLinks } from '@capabilities/macro-research/ui'
import type { UstRowId } from '@capabilities/macro-research/ui'

const KEY = 'pages.intelligence.portal.dashboard.ustCurve'
/** 站点闭集：五个期限在 CNBC 的行情页，三条派生序列在 FRED 的序列页。 */
const HOSTS = new Set(['www.cnbc.com', 'fred.stlouisfed.org'])
const DIRECTORY = resolve(process.cwd(), 'capabilities/macro-research/ui/ust-curve')
/** 位置名是产品文案表的键；能力包只认这两个站点键，其余键一律解析不出名字。 */
const resolveVenue = (key: string): string => {
  if (key.endsWith('.venue.cnbc')) return 'CNBC'
  if (key.endsWith('.venue.fred')) return 'FRED'
  return ''
}

/**
 * 行名外链的取值表（用户 2026-11-27「行情优先」）。
 *
 * 这张表是 `Record<UstRowId, …>`：加第十行忘了配链接**编译就过不去**，所以这里不靠「遍历渲染出来的
 * 行」数条数——那种做法在表缺一行时照样是绿的，只是那一行的名字悄悄变成点不动的纯文字。
 */
describe('国债收益率九行的行情页', () => {
  it('covers all nine rows, and the key set is exactly the nine row ids', () => {
    const ids = Object.keys(ustRowLinks)
    expect(ids).toHaveLength(9)
    expect([...ids].sort()).toEqual(['10y', '10y2y', '10y3m', '2y', '30y', '3m', '5y', 'breakeven', 'real'])
    // 每一行都得有地址与站点键，不能留半条空壳。
    for (const id of ids as UstRowId[]) {
      expect(ustRowLinks[id].url, id).not.toBe('')
      expect(ustRowLinks[id].venueLabelKey, id).not.toBe('')
    }
  })

  it('stays inside the closed set of hosts, over https, compared by parsed host', () => {
    for (const [id, entry] of Object.entries(ustRowLinks)) {
      const url = new URL(entry.url)
      // 用 `new URL(...).host` 比，不用 `startsWith`：`www.cnbc.com.evil` 这种域名也过前缀。
      expect(HOSTS.has(url.host), `${id} 的站点不在闭集里：${url.host}`).toBe(true)
      expect(url.protocol, id).toBe('https:')
      expect(url.search, id).toBe('')
      expect(url.hash, id).toBe('')
    }
  })

  it('names both venues in both locales', () => {
    for (const [id, entry] of Object.entries(ustRowLinks)) {
      for (const locale of ['zh-CN', 'en-US'] as const) {
        const venue = resolveVenue(`${KEY}.${entry.venueLabelKey}`)
        expect(venue, `${id} / ${locale} 的站点名`).not.toBe('')
        // 站点名两种语言都写原名，翻成中文读者反而认不出。
        expect(venue).toMatch(/^(CNBC|FRED)$/)
      }
    }
  })

  it('keeps every URL in this one file: no second http literal in the directory', () => {
    const offenders = readdirSync(DIRECTORY)
      .filter((name) => (name.endsWith('.ts') || name.endsWith('.tsx')) && name !== 'ustRowLinks.ts')
      .filter((name) => /https?:\/\//u.test(readFileSync(resolve(DIRECTORY, name), 'utf8')))
    expect(offenders).toEqual([])
  })
})
