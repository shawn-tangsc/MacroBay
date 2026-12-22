/**
 * 辰龙的七问（用户 2026-12-06 22:2x，按 v2 技能的问法）——event-watch 分析档位自己的题面（A7）。
 * 原来住产品 `analysisSessionDialoguePrototype.ts`，按能力归属搬入本包；产品旧路径只转出。
 */
import type { SessionOpenQuestion, SessionOpenQuestionSet } from '@capabilities/shared-contracts'

export const calendarEventQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'event', zh: '这场发布是什么？谁发布的、什么时候、指标是什么，实际值多少，对比预期与前值偏离多少；预期来源要说清（机构共识 / 市场定价 / 未取到）。', en: 'What was released? Who, when, the indicator, the actual value, and how far it missed or beat the consensus and previous; name the source of the consensus.' },
  { id: 'variables', zh: '3–7 个关键变量，每个写「当前读数（哪个读口、哪个窗口）＋ 关键阈值」；读口里没有阈值读数就写「这次没有对应阈值读数」，不许自己编一个整数。', en: 'Three to seven key variables, each with its current reading (tool and window) and its threshold; if no threshold reading exists, say so instead of inventing a number.' },
  { id: 'transmission', zh: '传导链：主链一条、次链最多两条，每条写「第一环 → … → 最后影响什么」，标时滞（即时 / 1–3 天 / 1–4 周 / 1–3 月）以及是放大还是衰减。', en: 'The transmission: one main chain and up to two secondary, each from the first link to the last, tagged with its lag and whether it amplifies or fades.' },
  { id: 'pricing', zh: '定价：政策区间与市场定价差多少、实际利率读数与方向、发布后 15 分钟跨资产反应（必须写「反应未走完」）。', en: 'Pricing: the gap between the policy range and market pricing, the real-rate level and direction, and the 15-minute cross-asset reaction (say the reaction is not finished).' },
  { id: 'scenarios', zh: '情景：乐观 / 中性 / 悲观三档，各写触发条件与概率粗档（低 / 中 / 高，不写百分数）。', en: 'Scenarios: bull, base and bear, each with its trigger and a coarse probability tier — never a percentage.' },
  { id: 'plan', zh: '该怎么做？先用一句话说这场的含义，然后另起两行「建议：…」「避免：…」；这两行只写动作，不写数字、百分比或价位。', en: 'What should the reader do? One sentence on what this release means, then two lines: 建议 and 避免 — actions only, no numbers or price levels.' },
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡。不要写别的。', en: 'One line only: direction and confidence. Nothing else.' }
])

export const calendarEventQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'calendar-event', questions: calendarEventQuestions })
