import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  analysisLocalModelRejectionCode,
  analysisModelRejectionOf,
  hostOfBaseUrl,
  isLocalOrPrivateHost
} from '@platform/ai/analysis-run/run/localModelGuard'

/**
 * 解读不许跑在本机/内网模型上（用户 2026-12-08：本机那台只做评分与翻译）。
 *
 * 判据有两条腿：供应商分类（预设数据）与地址主机（自定义供应商可以起任何名字）。
 * 只按 id 判，`my-cloud` 指向 192.168 就漏了；只按地址判，预设里的 ollama 换个地址写法也漏。
 */
describe('本机/内网主机的判法', () => {
  it('回环、全零、私有网段、mDNS 都算本机或内网', () => {
    for (const host of ['localhost', '127.0.0.1', '::1', '0.0.0.0', '10.1.2.3', '192.168.0.182', '172.16.0.1', '172.31.255.254', 'mac-mini.local']) {
      expect(isLocalOrPrivateHost(host), host).toBe(true)
    }
  })

  it('公网地址不算：172 段只认 16–31，别的别一刀切', () => {
    for (const host of ['api.deepseek.com', '8.8.8.8', '172.15.0.1', '172.32.0.1', '11.0.0.1', '192.169.0.1']) {
      expect(isLocalOrPrivateHost(host), host).toBe(false)
    }
  })

  it('从 baseUrl 取主机：带不带协议头都认，取不出就不猜', () => {
    expect(hostOfBaseUrl('http://192.168.0.182:8090/v1')).toBe('192.168.0.182')
    expect(hostOfBaseUrl('192.168.0.182:8090/v1')).toBe('192.168.0.182')
    expect(hostOfBaseUrl('https://api.deepseek.com/v1')).toBe('api.deepseek.com')
    expect(hostOfBaseUrl('')).toBeUndefined()
    expect(hostOfBaseUrl('   ')).toBeUndefined()
  })
})

describe('这次分析要用的模型允许吗', () => {
  it('预设里的本地供应商一律不许：ollama 就是本机那一台', () => {
    expect(analysisModelRejectionOf({ providerId: 'ollama' })).toBe(analysisLocalModelRejectionCode)
    // 同一档的其它本地运行时也一样，不靠一份手写名单。
    expect(analysisModelRejectionOf({ providerId: 'lmstudio' })).toBe(analysisLocalModelRejectionCode)
  })

  it('自定义供应商指向内网地址同样不许：名字叫什么都救不了它', () => {
    expect(analysisModelRejectionOf({ providerId: 'my-cloud', baseUrl: 'http://192.168.0.182:8090/v1' }))
      .toBe(analysisLocalModelRejectionCode)
    expect(analysisModelRejectionOf({ providerId: 'my-cloud', baseUrl: 'http://localhost:8090/v1' }))
      .toBe(analysisLocalModelRejectionCode)
  })

  it('云端供应商放行：不许一刀切把正常路径挡死', () => {
    expect(analysisModelRejectionOf({ providerId: 'deepseek' })).toBeUndefined()
    expect(analysisModelRejectionOf({ providerId: 'my-cloud', baseUrl: 'https://api.example.com/v1' })).toBeUndefined()
  })

  it('没有供应商 id 就不判（空串不是「本地」）', () => {
    expect(analysisModelRejectionOf({ providerId: '' })).toBeUndefined()
    expect(analysisModelRejectionOf({ providerId: '   ' })).toBeUndefined()
  })
})

describe('判据只有一处：两条线共用，不许各写一份', () => {
  const sourceRoot = join(process.cwd(), 'products/market-intelligence/service')
  const platformRoot = join(process.cwd(), 'platform/ai/analysis-run')
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return walk(full)
    return full.endsWith('.ts') && !full.includes('.test.') ? [full] : []
  })

  it('拒绝码与「本地分类」判断只在本文件出现', () => {
    // 市场线与新闻线都走同一个编排器，判据落在模型解析那一层（`resolveModelForRunGate`）。
    // 谁在一条线上再写一份，这里立刻红——这周已经因为「判据复制成两份」返工三次。
    const files = [...walk(sourceRoot), ...walk(platformRoot)]
    const codeHits = files.filter(file => readFileSync(file, 'utf8').includes("'analysis-local-model-not-allowed'"))
    expect(codeHits.map(file => basename(file))).toEqual(['localModelGuard.ts'])
    const categoryHits = files.filter(file => readFileSync(file, 'utf8').includes('providerCategoryOf('))
    expect(categoryHits.map(file => basename(file))).toEqual(['localModelGuard.ts'])
  })
})
