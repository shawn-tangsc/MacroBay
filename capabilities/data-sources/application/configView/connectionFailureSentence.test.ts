import { describe, expect, it } from 'vitest'

import { credentialVerificationLine } from './connectionFailureSentence'

/**
 * The one line the reader sees for the CryptoETF source. Four states, always visible, and no claim
 * this build cannot back: the "last verified at" sentence was retired because `lastValidatedAt`
 * falls back to the key's save time after a restart — it would show "verified" for a key nobody ever
 * tested.
 */

const TEXT = {
  zh: {
    'settings.intelligenceSources.syncRun.failureCodes.credential-missing': '还没有配置 API Key',
    'settings.intelligenceSources.syncRun.failureCodes.credential-invalid': 'API Key 被数据源拒绝',
    'settings.intelligenceSources.syncRun.failureCodes.plan-restricted': '当前套餐不允许访问这个接口',
    'settings.intelligenceSources.syncRun.failureCodes.rate-limited': '被数据源限流，稍后会自动重试',
    'settings.intelligenceSources.syncRun.failureCodes.transport-unavailable': '网络不可达，请检查代理设置',
    'settings.intelligenceSources.syncRun.failureCodes.response-shape-invalid': '数据源返回的结构和预期不一样',
    'settings.intelligenceSources.connectionFailed': '连接失败',
    'settings.intelligenceSources.credentialVerification.succeeded': '连接正常',
    'settings.intelligenceSources.credentialVerification.failed': '连接失败：{reason}',
    'settings.intelligenceSources.credentialVerification.savedUnverified': '已保存，还没验证过；点「测试连接」'
  },
  en: {
    'settings.intelligenceSources.syncRun.failureCodes.credential-missing': 'Not configured yet',
    'settings.intelligenceSources.syncRun.failureCodes.credential-invalid': 'API Key rejected by the source',
    'settings.intelligenceSources.connectionFailed': 'Connection failed',
    'settings.intelligenceSources.credentialVerification.succeeded': 'Connection works',
    'settings.intelligenceSources.credentialVerification.failed': 'Connection failed: {reason}',
    'settings.intelligenceSources.credentialVerification.savedUnverified': 'Saved, not yet verified'
  }
} as const

function resolveTextIn(language: 'zh' | 'en'): (key: string) => string {
  return (key) => {
    const table = TEXT[language] as Record<string, string | undefined>
    return table[key] ?? ''
  }
}

const zh = resolveTextIn('zh')
const en = resolveTextIn('en')

function line(overrides: Partial<Parameters<typeof credentialVerificationLine>[0]> = {}) {
  return credentialVerificationLine({
    show: true,
    resolveText: zh,
    hasCredential: true,
    feedback: undefined,
    ...overrides
  })
}

describe('the verification-only status line', () => {
  it('says 未配置 before a key is saved, and 已保存待验证 after', () => {
    expect(line({ hasCredential: false })).toEqual({ message: '还没有配置 API Key', tone: 'info' })
    expect(line()).toEqual({ message: '已保存，还没验证过；点「测试连接」', tone: 'info' })
  })

  it('names the reason when the test failed, one sentence per group', () => {
    const failed = (failureCode: string) => line({ feedback: { kind: 'failed', failureCode } })!
    expect(failed('credential-invalid')).toEqual({ message: '连接失败：API Key 被数据源拒绝', tone: 'error' })
    expect(failed('plan-restricted')).toEqual({ message: '连接失败：当前套餐不允许访问这个接口', tone: 'error' })
    expect(failed('rate-limited')).toEqual({ message: '连接失败：被数据源限流，稍后会自动重试', tone: 'error' })
    expect(failed('transport-unavailable')).toEqual({ message: '连接失败：网络不可达，请检查代理设置', tone: 'error' })
    expect(failed('response-shape-invalid')).toEqual({ message: '连接失败：数据源返回的结构和预期不一样', tone: 'error' })
    // A code nobody maps must still say something true: the generic failure, never the raw code.
    const unknown = failed('some-future-code').message
    expect(unknown.startsWith('连接失败：')).toBe(true)
    expect(unknown).not.toContain('some-future-code')
  })

  it('says only that the connection works — no build status in the sentence', () => {
    // 用户 2026-11-13：「本版只验证密钥、不采集数据」这类讲我们做到哪一步的话不许进界面。
    expect(line({ feedback: { kind: 'succeeded' } })).toEqual({ message: '连接正常', tone: 'success' })
    expect(credentialVerificationLine({
      show: true, resolveText: en, hasCredential: true, feedback: { kind: 'succeeded' }
    })).toEqual({ message: 'Connection works', tone: 'success' })
    for (const text of [zh, en]) {
      const sentence = credentialVerificationLine({
        show: true, resolveText: text, hasCredential: true, feedback: { kind: 'succeeded' }
      })!.message
      expect(sentence).not.toMatch(/本版|这一版|this version|this build|不采集|does not collect/i)
    }
  })

  it('stays off for other providers and until the credential state is known', () => {
    expect(line({ show: false })).toBeUndefined()
    expect(line({ hasCredential: undefined })).toBeUndefined()
  })

  it('never claims a verification time — that fact cannot be recovered after a restart', () => {
    for (const language of ['zh', 'en'] as const) {
      const text = resolveTextIn(language)
      for (const feedback of [{ kind: 'succeeded' } as const, { kind: 'failed', failureCode: 'credential-invalid' } as const, undefined]) {
        const sentence = credentialVerificationLine({
          show: true, resolveText: text, hasCredential: true, feedback
        })?.message ?? ''
        expect(sentence).not.toMatch(/上次验证|last verified/i)
      }
    }
  })
})
