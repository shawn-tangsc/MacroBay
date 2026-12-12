import { describe, expect, it } from 'vitest'
import {
  MARKET_STATE_WEEKLY_TRIGGER_PREFIX,
  marketStateWeeklyProfile,
  sessionProfileIdForRun,
  sessionProfileOf
} from './analysisSessionProfiles'

const questionOf = (id: string) => marketStateWeeklyProfile.questions.find(question => question.id === id)!

/**
 * 周档（技术方案 184、需求稿 183）。这一档只解决一件事：**每周一次的环境判断，问法与盘中那套不同**。
 *
 * 三条守卫都在守「题面会写出读者看到的东西」：
 * ① 窗口写「过去三天」——事实层没有 7d 收益，写「七天」等于让三条依据全部缺；
 * ② 仓位只有三句文字、没有数字——用户 2026-12-13 定：文字可以、数字不许入代码；
 * ③ 选档按触发键，不按生肖——周档跑在同一只子鼠名下，只看生肖会拿到盘中那六个问题。
 */
describe('周档真的注册成了一档', () => {
  it('is reachable through the profile table', () => {
    expect(sessionProfileOf('market-state-weekly')).toBe(marketStateWeeklyProfile)
  })

  it('asks the six weekly questions in order', () => {
    expect(marketStateWeeklyProfile.questions.map(question => question.id))
      .toEqual(['conclusion', 'reasoning', 'expectation', 'event', 'action', 'chip'])
  })

  it('reuses the market-state section titles instead of adding reader-visible ones', () => {
    // 四段标题是 `market-state` 那一套：周档与盘中是同一只子鼠、同一个详情面，不新增标题文案。
    expect(marketStateWeeklyProfile.narrative.labels).toBe('market-state')
    expect(marketStateWeeklyProfile.narrative.sections.map(section => section.key))
      .toEqual(['previous', 'judgement', 'expectation', 'plan'])
    expect(marketStateWeeklyProfile.summaryFrom).toBe('conclusion')
    expect(marketStateWeeklyProfile.planQuestionId).toBe('action')
    expect(marketStateWeeklyProfile.chipQuestionId).toBe('chip')
  })
})

describe('题面只说过去三天', () => {
  it('names the three-day window and never the seven-day one', () => {
    const conclusion = questionOf('conclusion')
    expect(conclusion.zh).toContain('过去三天')
    expect(conclusion.zh).not.toContain('过去七天')
    expect(conclusion.en).toContain('past three days')
    expect(conclusion.en).not.toContain('past seven')
  })

  it('never asks for a reading the fact layer cannot give', () => {
    // `7d` 只是取数范围，分析事实的窗口表到 3 天为止（crossAssetAnalysisWindows.ts）。
    // 谁把 `price-return-7d` 加进某一问的白名单，这一问就会永远写缺口——这条挡住它。
    for (const question of marketStateWeeklyProfile.questions) {
      expect(question.metrics, question.id).not.toContain('price-return-7d')
    }
  })

  it('asks for exactly three pieces of evidence, with BTC and ETH counting as one', () => {
    const reasoning = questionOf('reasoning')
    expect(reasoning.zh).toContain('恰好三条')
    expect(reasoning.zh).toContain('BTC 与 ETH 算同一件事')
    expect(reasoning.en).toContain('exactly three')
  })

  it('closes the environment name set to the five Chinese tiers', () => {
    const conclusion = questionOf('conclusion')
    for (const tier of ['风险规避', '折现率主导', '风险偏好', '风险偏好修复', '加密独走']) {
      expect(conclusion.zh, tier).toContain(tier)
    }
  })
})

describe('仓位只出文字，不出数字', () => {
  const action = questionOf('action')

  it('offers the fixed three words and the fixed three position words', () => {
    for (const word of ['继续做', '降频', '停手', '能满做', '半做', '不做', '建议', '不是交易指令']) {
      expect(action.zh, word).toContain(word)
    }
  })

  it('offers those words as the whole option list, nothing appended', () => {
    // 钉死**选项子句本身**，而不是只看几个词在不在：写成「能满做三成」时那三个词仍在，
    // 只是后面跟了个数字——而那正是用户禁止的（仓位只给文字）。逐字钉子句才挡得住。
    expect(action.zh).toContain('只许从这三句里选一句：继续做 / 降频 / 停手')
    expect(action.zh).toContain('只许从这三句里选一句：能满做 / 半做 / 不做')
  })

  it('puts no ASCII figure in either language', () => {
    // 便宜的棘轮：挡住往题面里写「30%」「0.3」这类。中文数字（三成）它挡不住，
    // 所以真正的守卫是上一条「选项子句逐字钉死」——别把这条当成内容判决。
    expect(action.zh).not.toMatch(/\d/)
    expect(action.en).not.toMatch(/\d/)
  })

  it('sends an unjudgeable week to the two safest words', () => {
    expect(action.zh).toContain('判不出的时候，两句就是「停手」和「不做」')
  })
})

describe('选档：触发键优先，生肖兜底', () => {
  it('routes the weekly key to the weekly profile, even under the market-state role', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'market-state.weekly.2026-W50' })).toBe('market-state-weekly')
    expect(sessionProfileIdForRun({
      triggerKey: `${MARKET_STATE_WEEKLY_TRIGGER_PREFIX}2026-W50`,
      zodiacKey: 'market-state'
    })).toBe('market-state-weekly')
  })

  it('leaves the intraday market-state run on the intraday questions', () => {
    expect(sessionProfileIdForRun({ zodiacKey: 'market-state' })).toBe('market-state')
    expect(sessionProfileIdForRun({ triggerKey: 'signal.market-state.range-break', zodiacKey: 'market-state' }))
      .toBe('market-state')
  })

  it('keeps the earlier trigger-key routing intact', () => {
    expect(sessionProfileIdForRun({ triggerKey: 'signal.ust-rates.curve-shift', zodiacKey: 'macro-calendar' }))
      .toBe('ust-rates')
    expect(sessionProfileIdForRun({})).toBeUndefined()
  })
})
