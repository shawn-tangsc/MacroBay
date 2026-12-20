import { describe, expect, it } from 'vitest'

import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { marketIntelligenceSkills } from '@products/market-intelligence/catalogs/agentSkills'
import { workLogText } from '../desktop/shared/i18n/text/pages/workLog'
import { zodiacPersonaEntry } from '@products/market-intelligence/catalogs/zodiacPersonas'

/**
 * 改名守卫（用户 2026-12-11 定的「场所/机构」名字：12 只一次性换名）。
 *
 * 判据：**读者看得见的地方**不许留旧模块名——角色表 title/moduleName、技能标题、
 * 殿上工作记录行标题（两语）、人设里「你在软件里管「…」」那句。
 *
 * 明确**保留**的旧词（逐个说明，不一刀切）：
 * - 「日历播报」：丑牛的一种**动作**（广播通知标题），不是模块名（2026-12-11 定名时就保留）；
 * - 「重点舆情」「永续持仓」「宏观发布」「市场状态」「资金面」：分析档案 / 来源分类的**分类档名**
 *   （`analysisProfileTexts`、`productText` 的 category），与模块显示名是两个轴；
 * - 「网上取证」「日历发布解读」这类技能名说的是动作，不是模块。
 *
 * 例外里的例外（2026-12-14）：读者面前「干支 + 分类档」是同一行显示的（推送标题、触发来源行），
 * 分类档若还写旧模块名，等于把旧名又印一遍。所以 **`marketStatus`、`scheduledOpen` 两档已跟模块名
 * 同步成「行情观察台」「开盘钟楼」**（`productText` 的 category 与服务的 `titleByCategory` 一起改，
 * `analysisTriggerOriginCopy.test.ts` 逐字守着）；其余分类档保留原名，没跟着改。
 */
const RENAMES = [
  { zh: '子鼠', old: '市场状态', next: '行情观察台' },
  { zh: '丑牛', old: '宏观事件监听', next: '事件监听台' },
  { zh: '寅虎', old: '恐惧贪婪', next: '情绪交易所' },
  { zh: '卯兔', old: '每日简报', next: '日报社' },
  { zh: '辰龙', old: '宏观发布', next: '宏观研究所' },
  { zh: '巳蛇', old: '审稿发帖', next: '新闻编辑部' },
  { zh: '午马', old: '复盘', next: '复盘台' },
  { zh: '未羊', old: '资金面', next: '资金账房' },
  { zh: '申猴', old: '重点舆情', next: '情报黑市' },
  { zh: '酉鸡', old: '定时盘口', next: '开盘钟楼' },
  { zh: '戌狗', old: '永续持仓', next: '合约赌坊' },
  { zh: '亥猪', old: '看行情做交易', next: '交易厅' }
] as const

/** 读者可见文本里允许保留旧词的地方（每条都有理由，见文件头）。 */
const KEPT_AS_ACTION_OR_CATEGORY = new Set([
  '日历播报', '网上取证', '日历发布解读',
  // 「AI 编辑」是分析助手的技能名（它写的是一期简报怎么编），不是卯兔那个模块的显示名。
  '每日简报 AI 编辑'
])

const readTexts = (value: unknown): string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(readTexts)
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(readTexts)
  return []
}

describe('十二生肖改名（机构化名字）', () => {
  it('角色表：title 与 moduleName 都是新名（moduleName 等于 title 第二段）', () => {
    for (const rename of RENAMES) {
      const role = allAgentRoles.find((candidate) => candidate.zh === rename.zh && candidate.beastAge !== undefined)
      expect(role, rename.zh).toBeDefined()
      expect(role!.title).toBe(`${rename.zh} · ${rename.next}`)
      expect(role!.moduleName).toBe(rename.next)
    }
  })

  it('技能标题里没有旧模块名（动作类名字除外）', () => {
    for (const skill of marketIntelligenceSkills) {
      for (const rename of RENAMES) {
        if (KEPT_AS_ACTION_OR_CATEGORY.has(skill.title)) continue
        // 新名可能包含旧名（「复盘台」含「复盘」）：先把新名剔掉再判旧名残留。
        expect(skill.title.split(rename.next).join('').includes(rename.old), `${skill.id} 标题仍是旧名「${rename.old}」`).toBe(false)
      }
    }
  })

  it('殿上工作记录行标题（中英两份）没有旧模块名', () => {
    for (const language of ['zh-CN', 'en-US'] as const) {
      for (const text of readTexts(workLogText[language].title)) {
        for (const rename of RENAMES) {
          if (KEPT_AS_ACTION_OR_CATEGORY.has(text)) continue
          // 「丑牛 · 日历播报」这类动作键保留：它含的是动作词，不是模块名。
          if (text.includes('日历播报')) continue
          expect(text.split(rename.next).join('').includes(rename.old), `${language} 行标题仍是旧名「${rename.old}」：${text}`).toBe(false)
        }
      }
    }
  })

  it('人设里「你在软件里管「…」」那句用的是新名', () => {
    for (const rename of RENAMES) {
      const role = allAgentRoles.find((candidate) => candidate.zh === rename.zh && candidate.beastAge !== undefined)
      const persona = zodiacPersonaEntry(role!.agentId)
      expect(persona, rename.zh).toBeDefined()
      expect(persona!.zh).toContain(`你在软件里管「${rename.next}」`)
      expect(persona!.zh).not.toContain(`你在软件里管「${rename.old}」`)
    }
  })
})
