import { describe, expect, it } from 'vitest'

import { EGRESS_IP_FAILURE_CODES } from '../contracts/egressIp'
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

  it('快照仍只说请求；重同步按真实窗口重建表述，不声称窗口外被清除', () => {
    expect(retrospectText['zh-CN']['retrospect.settings.lastSnapshot']).toContain('请求')
    expect(retrospectText['zh-CN']['retrospect.settings.lastResync']).not.toContain('请求')
    expect(retrospectText['en-US']['retrospect.settings.lastSnapshot']).toContain('request')
    expect(retrospectText['en-US']['retrospect.settings.lastResync']).not.toContain('request')
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const key of ['retrospect.settings.lastSnapshot', 'retrospect.settings.lastResync', 'retrospect.settings.neverSynced']) {
        const value = retrospectText[language][key] ?? ''
        expect(value, `${language}:${key}`).not.toMatch(/已落库|已更新|已保存|stored|updated|saved/iu)
      }
      // 重同步是真实窗口重建：须写明 30 天窗口与窗口外保留，不声称清空窗口外。
      const resyncBody = retrospectText[language]['retrospect.settings.resyncBody'] ?? ''
      expect(resyncBody, `${language}:resyncBody`).toMatch(language === 'zh-CN' ? /30 天/u : /30 days/u)
      expect(resyncBody, `${language}:resyncBody`).toMatch(language === 'zh-CN' ? /重建/u : /rebuild/iu)
      expect(resyncBody, `${language}:resyncBody`).not.toMatch(/清空|清除全部|clear all/iu)
      // 交易同步开关文案不得声称已同步最近 30 天（由状态区如实显示）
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

  it('对外 IP 文案与 PRD §7.2 / §7.3 一致；失败原因键与闭集一一对应；不写「没有 IP」', () => {
    const zh = retrospectText['zh-CN']
    const en = retrospectText['en-US']
    expect(zh['retrospect.settings.egressIp.label']).toBe('对外 IP')
    expect(en['retrospect.settings.egressIp.label']).toBe('Outbound IP')
    expect(zh['retrospect.settings.egressIp.hint'])
      .toBe('交易所看到的 IP。走代理时是代理出口 IP；把它加入 API Key 的 IP 白名单。')
    expect(en['retrospect.settings.egressIp.hint'])
      .toBe("The IP the exchange sees. With a proxy, this is the proxy's outbound IP. Add it to the API key's IP allowlist.")
    expect(zh['retrospect.settings.egressIp.loading']).toBe('正在获取对外 IP…')
    expect(en['retrospect.settings.egressIp.loading']).toBe('Checking the outbound IP…')
    expect(zh['retrospect.settings.egressIp.unavailable']).toBe('暂时拿不到对外 IP。可以重试。')
    expect(en['retrospect.settings.egressIp.unavailable']).toBe("Couldn't load the outbound IP right now. Try again.")
    expect(zh['retrospect.settings.egressIp.retry']).toBe('重试')
    expect(en['retrospect.settings.egressIp.retry']).toBe('Try again')
    expect(zh['retrospect.settings.egressIp.refresh']).toBe('刷新对外 IP')
    expect(en['retrospect.settings.egressIp.refresh']).toBe('Refresh outbound IP')
    expect(zh['retrospect.settings.egressIp.reason.proxy-error']).toBe('网络或代理不可用。')
    expect(zh['retrospect.settings.egressIp.reason.network-error']).toBe('网络或代理不可用。')
    expect(zh['retrospect.settings.egressIp.reason.timeout']).toBe('对外 IP 查询服务暂时不可用。')
    expect(zh['retrospect.settings.egressIp.reason.rate-limited']).toBe('对外 IP 查询过于频繁，请稍后重试。')
    expect(zh['retrospect.settings.egressIp.reason.invalid-response']).toBe('对外 IP 查询返回了无法识别的内容。')
    expect(en['retrospect.settings.egressIp.reason.proxy-error']).toBe('Network or proxy unavailable.')
    expect(en['retrospect.settings.egressIp.reason.timeout']).toBe('The outbound IP lookup service is unavailable.')
    expect(en['retrospect.settings.egressIp.reason.rate-limited']).toBe('Too many outbound IP lookups. Try again later.')
    expect(en['retrospect.settings.egressIp.reason.invalid-response'])
      .toBe('The outbound IP lookup returned an unrecognized response.')
    const reasonKeys = Object.keys(zh)
      .filter((key) => key.startsWith('retrospect.settings.egressIp.reason.'))
      .map((key) => key.slice('retrospect.settings.egressIp.reason.'.length))
      .sort()
    expect(reasonKeys).toEqual([...EGRESS_IP_FAILURE_CODES].sort())
    for (const source of [zh, en]) {
      for (const [key, value] of Object.entries(source)) {
        if (!key.startsWith('retrospect.settings.egressIp.')) continue
        expect(value, key).not.toMatch(/没有 IP|没有IP|no IP|no ip|无 IP/iu)
      }
    }
  })

  it('设置面采集节奏四键按 5b834a7/§6.28 定稿逐字，且无旧 15 秒/15s 残留', () => {
    const zh = retrospectText['zh-CN']
    const en = retrospectText['en-US']
    expect(zh['retrospect.settings.strategy.manualDesc']).toBe('只在你点「刷新快照」或「重同步交易」时更新；账户快照与交易同步都不自动更新。')
    expect(zh['retrospect.settings.strategy.balancedDesc']).toBe('每 5 分钟刷新账户快照；交易同步开启时每 1 分钟拉取成交和收入。')
    expect(zh['retrospect.settings.strategy.realtimeDesc']).toBe('每 5 分钟刷新账户快照；交易同步开启时每 1 分钟更新成交（有实时流的连接走推送并每 1 分钟用接口兜底）；对账约每 15 分钟一次。')
    expect(zh['retrospect.settings.pollLine']).toBe('交易同步开启时每 1 分钟轮询一次，v1 不建私有流。')
    expect(en['retrospect.settings.strategy.manualDesc']).toBe('Updates only when you choose Refresh snapshot or Resync trades; neither account snapshots nor trade sync update automatically.')
    expect(en['retrospect.settings.strategy.balancedDesc']).toBe('Refreshes account snapshots every 5 minutes; fetches fills and income every minute when trade sync is on.')
    expect(en['retrospect.settings.strategy.realtimeDesc']).toBe('Refreshes account snapshots every 5 minutes. When trade sync is on, fills update every minute (connections with a live stream use the stream plus a once-a-minute REST fallback); reconciliation runs about every 15 minutes.')
    expect(en['retrospect.settings.pollLine']).toBe('Polls every minute when trade sync is on; no private stream in v1.')
    for (const text of [zh['retrospect.settings.strategy.manualDesc']!, zh['retrospect.settings.strategy.balancedDesc']!, zh['retrospect.settings.strategy.realtimeDesc']!, zh['retrospect.settings.pollLine']!]) {
      expect(text).not.toContain('15 秒')
    }
    for (const text of [en['retrospect.settings.strategy.manualDesc']!, en['retrospect.settings.strategy.balancedDesc']!, en['retrospect.settings.strategy.realtimeDesc']!, en['retrospect.settings.pollLine']!]) {
      expect(text).not.toContain('15 seconds')
    }
  })

  it('交易筛选空态英文与 N58 回补中未归属文案按原型逐字', () => {
    const zh = retrospectText['zh-CN']
    const en = retrospectText['en-US']
    expect(zh['retrospect.trades.empty.reasonFiltered']).toBe('可以清除或调整筛选后再看。')
    expect(en['retrospect.trades.empty.reasonFiltered']).toBe('Clear or adjust the filters and try again.')
    expect(zh['retrospect.trades.unassigned.countListed']).toBe('已列 {n} 条')
    expect(en['retrospect.trades.unassigned.countListed']).toBe('{n} listed so far')
    expect(zh['retrospect.trades.unassigned.pendingNotice'])
      .toBe('交易同步完成前，这里只列已确认的未归属收入；之后可能还会增加。')
    expect(en['retrospect.trades.unassigned.pendingNotice'])
      .toBe('Until trade sync completes, only unattributed income confirmed so far is listed; more may appear later.')
    expect(zh['retrospect.trades.unassigned.pendingEmptyReason'])
      .toBe('交易同步完成后，这里会显示完整的未归属收入。')
    expect(en['retrospect.trades.unassigned.pendingEmptyReason'])
      .toBe('Complete unattributed income will appear after trade sync completes.')
  })
})
