import { describe, expect, it } from 'vitest'

import { resolveRetrospectText, retrospectText } from './tables'

describe('retrospect 两语文案表', () => {
  it('两语键集相等且无空值', () => {
    const zh = Object.keys(retrospectText['zh-CN']).sort()
    const en = Object.keys(retrospectText['en-US']).sort()
    expect(en).toEqual(zh)
    for (const key of zh) {
      expect(retrospectText['zh-CN'][key]?.trim(), key).not.toBe('')
      expect(retrospectText['en-US'][key]?.trim(), key).not.toBe('')
    }
  })

  it('插值只填给定参数，不认识的占位符原样留在句子中', () => {
    expect(resolveRetrospectText('zh-CN', 'retrospect.settings.formMissing', { field: 'Passphrase' }))
      .toBe('必填字段未填：Passphrase。')
    expect(resolveRetrospectText('en-US', 'retrospect.settings.formMissing', { field: 'Passphrase' }))
      .toBe('Required field missing: Passphrase.')
    expect(resolveRetrospectText('zh-CN', 'retrospect.settings.formMissing')).toContain('{field}')
  })

  it('设置面用到的关键句与 PRD 逐字一致（不硬写 UTC+8）', () => {
    for (const key of [
      'retrospect.settings.waitlistDescription',
      'retrospect.settings.globalDefaultDescription',
      'retrospect.settings.clearBody',
      'retrospect.settings.writeKeyWarning',
      'retrospect.settings.formTestPass',
      'retrospect.settings.formTestPartial',
      'retrospect.settings.formTestFail'
    ]) {
      expect(retrospectText['zh-CN'][key], key).not.toContain('UTC+8')
      expect(retrospectText['en-US'][key], key).not.toContain('UTC+8')
    }
  })

  it('B1 只读触发的成功态只说请求/检查，不声称持仓或交易已落库/已更新', () => {
    expect(retrospectText['zh-CN']['retrospect.settings.lastSnapshot']).toContain('请求')
    expect(retrospectText['zh-CN']['retrospect.settings.lastResync']).toContain('请求')
    expect(retrospectText['en-US']['retrospect.settings.lastSnapshot']).toContain('request')
    expect(retrospectText['en-US']['retrospect.settings.lastResync']).toContain('request')
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const key of ['retrospect.settings.lastSnapshot', 'retrospect.settings.lastResync', 'retrospect.settings.neverSynced']) {
        const value = retrospectText[language][key] ?? ''
        expect(value, `${language}:${key}`).not.toMatch(/已落库|已更新|已保存|stored|updated|saved/iu)
      }
      // B1 重同步只是只读请求，不得说「重建交易账本/收入归属」
      expect(retrospectText[language]['retrospect.settings.resyncBody'] ?? '', `${language}:resyncBody`)
        .not.toMatch(/重建|账本|归因|rebuild|ledger|attribution/iu)
      // B1 交易同步只存开关，不得说「已同步最近 30 天」
      for (const key of ['retrospect.settings.tradeSyncOn', 'retrospect.settings.tradeSyncNever']) {
        expect(retrospectText[language][key] ?? '', `${language}:${key}`)
          .not.toMatch(/已同步最近 30 天|last 30 days synced/iu)
      }
    }
  })

  it('只读 Key 指引的 zh 显示名按 PRD §7.1（币安 / OKX（欧易）），en 保持 Binance / OKX', () => {
    expect(retrospectText['zh-CN']['retrospect.settings.infoCredsP1']).toContain('币安')
    expect(retrospectText['zh-CN']['retrospect.settings.infoCredsP1']).toContain('OKX（欧易）')
    expect(retrospectText['zh-CN']['retrospect.settings.infoCredsP1']).not.toContain('Binance')
    expect(retrospectText['en-US']['retrospect.settings.infoCredsP1']).toContain('Binance')
    expect(retrospectText['en-US']['retrospect.settings.infoCredsP1']).toContain('OKX')
  })
})
