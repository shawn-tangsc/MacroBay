/**
 * 盘口（酉鸡）五问的题面与问题集（② 层从产品的 `analysisSessionDialoguePrototype.ts` 搬入）。
 * 问题的返回形状与字段类型在 `@capabilities/shared-contracts`。
 */
import type { SessionOpenQuestion, SessionOpenQuestionSet } from '@capabilities/shared-contracts'

/**
 * 四问：**问的顺序**按推理链（过去 → 原因 → 预期 → 怎么做），**读者看到的顺序**是
 * 过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议（用户 2026-12-06 18:4x 给的四段）。
 * 预期排在原因之后问，是因为模型要先有原因才写得动预期；上屏时再按用户要的顺序重排。
 */
export const sessionOpenQuestions: readonly SessionOpenQuestion[] = Object.freeze([
  { id: 'previous', zh: '过去 8 小时这一盘是怎么走的？先说涨还是跌、幅度多少（只用这次给到的 8 小时读数），再说和另一个主流币比谁强谁弱。给具体数值，不许给时段起名字（不要写「亚洲盘」「欧洲盘」这类名字）。', en: 'How did the last 8 hours go? Give the move and the size, using only the 8-hour readings provided in this run, and say which of the two majors was stronger. Name the window, never the session.' },
  { id: 'judgement', zh: '是什么在主导？一两句说清原因：哪几股力量在推，依据的是哪几条读数。', en: 'What is driving it? One or two sentences: which forces, and on which readings.' },
  { id: 'expectation', zh: '后面 8 小时可能会怎样？只给方向与大致节奏，不写点位，**不要复述原因**（原因单独一段讲）。', en: 'What is likely over the next 8 hours? Direction and rough pace only, no price targets, and do not restate the reasons.' },
  // 局面那一句只讲打法：让模型复述「过去 8 小时怎样」会把它写进动作段，与 skill 的「动作段只写动作」冲突。
  { id: 'plan', zh: '该怎么做？先用一句话说这盘现在该怎么打（只讲打法，不重述涨跌、不复述读数），然后另起两行，固定写「建议：…」与「避免：…」各一句。**这两行只写动作**（等回踩确认、分批、减半、不追第一根放量、等确认再进），**不要写任何数字、百分比或价位**（例如不要写「跌 2% 再进」）。', en: 'What should the reader do? One sentence on how to play this session now — the plan only, no restating the move or the readings — then two fixed lines: 建议 and 避免. Those two lines name actions only (wait for the retest, scale in, halve, do not chase the first spike) — never a number, percentage or price level.' },
  // 用户 17:2x：**只有这一问是结构化的**，不混进别的回答。
  { id: 'chip', zh: '只回答一行：方向：偏多/偏空/震荡/暂不判断/信号冲突。不要写别的。', en: 'One line only: 方向：偏多/偏空/震荡/暂不判断/信号冲突. Nothing else.' }
])

export const sessionOpenQuestionSet: SessionOpenQuestionSet = Object.freeze({ id: 'session-open', questions: sessionOpenQuestions })
