import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { SIGNAL_ANALYSIS_STOP_REASONS } from '@capabilities/shared-contracts'

import { derivativesCapabilityManifest } from '../capability.manifest'
import {
  derivativesText,
  derivativesTextKeys,
  resolveDerivativesText,
  type DerivativesTextLanguage
} from './tables'

/**
 * T1 文案随包守卫（2026-12-19）。
 *
 * - 两语键集必须相等（漏译一个键就红，而不是屏上出现空串）；
 * - 码闭集 × 两语都有句子：停下的四个码、牌子常量两条、账本与失败码表都不许缺；
 * - 按码查表的顺序保留在句子层（`signalAnalysisCopyLookup`），这里守的是码表本身；
 * - manifest 的 `texts.module` 必须真指向本包的 `i18n/index.ts`。
 */
const LOCALES: readonly DerivativesTextLanguage[] = ['zh-CN', 'en-US']

describe('derivatives 包内两语码表', () => {
  it('两语键集完全相等（无多译、无漏译）', () => {
    const zh = [...derivativesTextKeys('zh-CN')].sort()
    const en = [...derivativesTextKeys('en-US')].sort()
    expect(en).toEqual(zh)
    expect(zh.length).toBeGreaterThan(250)
  })

  it('每个键在两语都有非空句子', () => {
    for (const locale of LOCALES) {
      for (const key of derivativesTextKeys(locale)) {
        const value = resolveDerivativesText(locale, key)
        expect(value, `${locale} · ${key}`).not.toBe('')
      }
    }
  })

  it('analysis-stop 闭集四个码两语都有句子', () => {
    for (const locale of LOCALES) {
      for (const code of SIGNAL_ANALYSIS_STOP_REASONS) {
        expect(derivativesText[locale].signalAnalysis.stoppedReasons[code], `${locale} · ${code}`).toBeTruthy()
      }
    }
  })

  it('牌子常量两条与账本码表两语都有句子，且 board 与账本不重码', () => {
    for (const locale of LOCALES) {
      const board = derivativesText[locale].signalAnalysis.boardReasons
      const ledger = derivativesText[locale].triggerStatus.reasons
      for (const code of ['signal-low-marker-only', 'signal-readiness-unavailable'] as const) {
        expect(board[code], `${locale} · ${code}`).toBeTruthy()
      }
      expect(Object.keys(ledger).length).toBeGreaterThan(10)
      expect(Object.keys(board).filter((code) => code in ledger)).toEqual([])
      for (const [code, text] of Object.entries(ledger)) expect(text, `${locale} · ${code}`).toBeTruthy()
    }
  })

  it('失败原因码表除两行作者句外都是 analysis- 码，两语都有句子', () => {
    const nonCodes = ['failureAuthor', 'failureAuthorUnknown']
    for (const locale of LOCALES) {
      const table = derivativesText[locale].failureReasons as Readonly<Record<string, string>>
      const keys = Object.keys(table)
      expect(keys.filter((key) => nonCodes.includes(key)).sort()).toEqual([...nonCodes].sort())
      const codes = keys.filter((key) => key.startsWith('analysis-'))
      expect(codes.length).toBeGreaterThan(10)
      for (const code of codes) expect(table[code], `${locale} · ${code}`).toBeTruthy()
    }
  })

  it('查不到返回空串、不回退成键名；参数占位按调用方给的值替换', () => {
    for (const locale of LOCALES) {
      expect(resolveDerivativesText(locale, 'cockpit.no-such-key')).toBe('')
      expect(resolveDerivativesText(locale, 'cockpitDrawer.headerMeta', { time: '09:45', count: '9' })).toContain('09:45')
    }
  })

  it('manifest 的 texts.module 指向本包 i18n 入口', () => {
    expect(derivativesCapabilityManifest.texts?.module).toBe('./i18n/index.ts')
    expect(existsSync(join(import.meta.dirname, 'index.ts'))).toBe(true)
  })
})
