import type { WorkLogActorDeclaration } from './workLog'

/**
 * 卯兔 · 每日简报 的记录结构（从 `workLogActors.ts` 抽出来：那份文件到 500 行门禁）。
 *
 * 2026-12-11 补出六个计数（Chief）：殿上那行原来只有打卡，标题与摘要都是空 `{}`。
 * 只存**参数与计数**，句子归殿上那份文案表——存句子换语言不变、重生成也不跟着变（第二份事实）。
 */
export const rabbitActorDeclaration: WorkLogActorDeclaration =   {
    actorKey: 'zodiac-rabbit',
    enabled: true,
    // 2：2026-12-11 补出 six 条计数（见下）；字段集合变了就 +1，读侧按版本决定认不认识。
    payloadSchemaVersion: 2,
    payload: {
      fields: [
        {
          name: 'edition',
          records: '日报期号，一份日报的身份；没生成就没有这一次工作',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.edition'],
        },
        {
          name: 'readingsRef',
          records: '六行读数的引用，逐行 { row, readingRef }；不复制数值',
          whenMissing: 'unavailable'
        },
        {
          name: 'missingBlocks',
          records: '缺了哪几块，每块带原因码；「确实没有」与「拿不到」用不同码',
          whenMissing: 'empty',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.missingBlocks'],
        },
        // 2026-12-11（Chief）：殿上那行只有打卡，补出「几条重点、涵盖哪些面」。
        // **只存计数**：句子由殿上按标题模板与标签拼，存句子则重生成不会跟着变（第二份事实）。
        {
          name: 'newsItems',
          records: '这一期要闻条数（`news.items.length`）；0 条是「今天确实没有」，不是读不到',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.newsItems'],
        },
        {
          name: 'macroItems',
          records: '这一期宏观事件条数（`news.macro.length`）；0 条是当天没有高影响事件',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.macroItems'],
        },
        {
          name: 'blocksWithContent',
          records: '六块叙事里有内容的块数（0–6）；只回答「有没有东西可读」，不判好坏',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.blocksWithContent'],
        },
        {
          name: 'readingsUnavailable',
          records: '四行读数里「读不到」的条数（state=unavailable）；与「没配」分开',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.readingsUnavailable'],
        },
        {
          name: 'readingsDisabled',
          records: '四行读数里「读者没配/关掉」的条数（state=source-disabled）；不是读不到',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.readingsDisabled'],
        },
        {
          name: 'fundsRowsWithValue',
          records: '资金组里有值的行数（0–3）；块数与「资金三行齐不齐」不是一个数',
          whenMissing: 'not-applicable',
          visible: true, labelKeys: ['pages.intelligence.portal.dashboard.workLog.field.rabbit.fundsRowsWithValue'],
        }
      ]
    },
    writePoints: ['W4'],
    eventKinds: ['ai-action'],
    titleKeys: ['pages.intelligence.portal.dashboard.workLog.title.rabbit.aiAction'],
    detailRef: ['edition'],
    explicitlyExcluded: '不复制日报正文（正文在日报库，复制就是第二份真相）；不把「缺块」写成「这一块没有内容」。'
  }
