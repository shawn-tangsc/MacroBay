import type { DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { briefingEditionPeriod } from '../../../contracts/dailyBriefing'
import { dailyBriefingGenerationPolicy } from '../../../contracts/dailyBriefing/policies'
import { dailyBriefingText } from '../../../desktop/shared/i18n/text/pages/dailyBriefing'

/**
 * 十二生肖殿 W4：一次日报生成落库后，殿上那一行要显示的**对象与摘要**（Chief 2026-12-11）。
 *
 * 三条规矩（来自契约与本次评审，写在这里免得下一个人改回去）：
 * 1. **标题只存参数，不存句子**（`contracts/workLog.ts` 信封注释）：日期/窗口/期号三件是参数，
 *    句子由殿上按 `title.rabbit.aiAction` 那份模板拼；
 * 2. **摘要存计数，不存拼好的话**（架构师 2026-12-11）：存句子后重生成不会跟着变，那就成了第二份事实；
 * 3. **数字从这一期的文档算**（产品经理同一条要求）：`newsItems` 用 `news.items.length`、
 *    `macroItems` 用 `news.macro.length`，块数与读数态从 `status.readings` 与各段现状数出来。
 *
 * 「六块有内容」不是「数据齐」：资金组三行可以三种状态（资金情绪 2026-12-11），所以另给
 * `fundsRowsWithValue`；读数里「读不到」与「没配」也分开（`readingsUnavailable` / `readingsDisabled`），
 * 它们回答的读者动作不同（真库里 4/4 满分而数据停在两天前就是只看计数的教训）。
 *
 * 老版次没有 `periodId` / `windowHours`：回退走既有的唯一实现（`briefingEditionPeriod` 与生成策略默认值），
 * 不在这里另写 `?? 'default'` 那种临时兜底。
 */
export type BriefingWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string | number>>
  detailRef: Readonly<Record<string, string | number>>
  payload: Readonly<{ summary: Readonly<Record<string, number>> }>
}>

function fillObject(template: string, date: string, hours: number): string {
  return template.split('{date}').join(date).split('{hours}').join(String(hours))
}

/** 六块叙事（键取自正文契约；`limits` 是页面级附录，不算第七块）。 */
const BLOCK_KEYS = ['news', 'macro', 'data', 'conclusion', 'basis', 'next'] as const

export function briefingWorkLogContent(document: DailyBriefingDocument): BriefingWorkLogContent {
  const edition = document.edition
  const period = briefingEditionPeriod(edition)
  const windowHours = typeof edition.windowHours === 'number' ? edition.windowHours : dailyBriefingGenerationPolicy.defaultWindowHours
  const newsItems = document.news.items.length
  const macroItems = document.news.macro.length
  const readings = document.status.readings
  const readingsUnavailable = readings.filter((row) => row.state === 'unavailable').length
  const readingsDisabled = readings.filter((row) => row.state === 'source-disabled').length
  const fundsRowsWithValue = document.data.funds.filter((row) => row.state === 'available').length
  const blocksWithContent = blockKeysWithContent(document).length
  const summary = Object.freeze({
    newsItems,
    macroItems,
    blocksWithContent,
    readingsUnavailable,
    readingsDisabled,
    fundsRowsWithValue
  })
  return Object.freeze({
    // 标题模板用 `editionDate`；其余两件按契约存参数（殿上要拼窗口/期号时不用再读库）。
    titleParams: Object.freeze({
      // 殿的公共读口认的键是 `object`：值按这一期自己的语言拼（英文期次不许出中文），
      // 但词只在文案表里（`workLogText.title.rabbit.object`），代码里不写「版」「小时窗口」。
      object: fillObject(dailyBriefingText[edition.locale].workLogObject, edition.date, windowHours),
      editionDate: edition.date,
      windowHours,
      periodId: period.periodId,
      newsItems,
      macroItems
    }),
    // 殿上点开的「记录内容」逐条读这里（登记表里 `visible` 的字段才显示）。
    detailRef: Object.freeze({ ...summary }),
    payload: Object.freeze({ summary })
  })
}

/**
 * 哪几块真有内容。判据只看「这一期的文档里有没有东西可读」，不判断写得好不好：
 * 内容质量归校验与编辑，记录只回答「有没有」。
 */
function blockKeysWithContent(document: DailyBriefingDocument): readonly string[] {
  const data = document.data
  const conclusion = document.conclusion
  const hasData = data.market.length > 0 || data.funds.length > 0 ||
    data.policyPath?.state === 'available' || data.leverage?.state === 'available' ||
    data.sentiment.fearGreed !== null || data.sentiment.news.state !== 'empty'
  const hasBasis = conclusion !== null && (conclusion.conditions.length > 0 || conclusion.counterEvidence.length > 0)
  const hasNext = document.next.items.length > 0 || document.next.focus !== undefined
  const present: Record<(typeof BLOCK_KEYS)[number], boolean> = {
    news: document.news.items.length > 0,
    macro: document.news.macro.length > 0,
    data: hasData,
    conclusion: conclusion !== null && typeof conclusion.summary === 'string' && conclusion.summary.length > 0,
    basis: hasBasis,
    next: hasNext
  }
  return BLOCK_KEYS.filter((key) => present[key])
}
