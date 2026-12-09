import { marketStateRuleNames } from '../../../service/intelligence/signals/marketStateRuleNames'
import { readingScenarioIds } from '../../../service/intelligence/signals/marketStateReadingChange'
import type { TriggerNoteNames } from './AnalysisConclusionSessionNarrative'

/**
 * 触发句要用的名字表：子鼠那 12 条规则 + 五条腿。
 *
 * 两处定义、这里只做**查表**，不另造名字：
 * - 规则名来自服务侧 `signals/marketStateRuleNames`（产出这些 id 的线维护，`acd65c9c4`）；
 * - 腿的读者名来自 `productText.triggerOrigin.triggerWhat`（与句式同一份词条）。
 *
 * 单独成模块是体积原因（详情页贴着 500 行门禁），行为与放在页面里一样。
 */
const zh = Object.freeze(Object.fromEntries(
  Object.entries(marketStateRuleNames).map(([id, name]) => [id, (name as { zh: string }).zh])
)) as Readonly<Record<string, string>>
const en = Object.freeze(Object.fromEntries(
  Object.entries(marketStateRuleNames).map(([id, name]) => [id, (name as { en: string }).en])
)) as Readonly<Record<string, string>>

export function marketStateRuleNamesOf(locale: string): Readonly<Record<string, string>> {
  return locale === 'zh-CN' ? zh : en
}

/** 五条腿的读者名：从触发句那一份词条取，不在这里另抄一套。 */
export function triggerLegNamesOf(origin: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const what = (origin as { triggerWhat?: Record<string, string> }).triggerWhat
  return {
    btc: what?.legBtc ?? 'BTC',
    eth: what?.legEth ?? 'ETH',
    nasdaq: what?.legNasdaq ?? 'nasdaq',
    dxy: what?.legDxy ?? 'dollar',
    gold: what?.legGold ?? 'gold'
  }
}

/**
 * 剧本序号 → 读者名：`readingScenarioIds` 的顺序 + `productText.reading.scenarios` 那一份名字。
 *
 * 顺序在服务侧（产出这些序号的那条线），名字在文案表——这里只把两者对齐，不另存一份名字。
 */
export function scenarioNamesOf(
  ids: readonly string[],
  names: Readonly<Record<string, string>>
): readonly (string | undefined)[] {
  return ids.map(id => names[id])
}

/**
 * 把「触发句要用的名字」一次性配齐：规则名表、腿名、剧本名、缺口句。
 *
 * 详情与时间轴**都调它**，只差自己的 locale——这样两面不会各拼一套（2026-12-10 时间轴漏改的根因）。
 * `origin` 就是 `productText.triggerOrigin`，`reading` 是 `productText.reading`。
 */
export function triggerNoteNamesOf(
  origin: Readonly<Record<string, unknown>>,
  reading: Readonly<{ scenarios?: Readonly<Record<string, string>> }> | undefined,
  locale: string
): TriggerNoteNames {
  const what = (origin as { triggerWhat: TriggerNoteNames['triggerWhat'] }).triggerWhat
  return {
    ...(origin as unknown as TriggerNoteNames),
    ruleMissing: (origin as { ruleMissing?: string }).ruleMissing ?? (origin as { ruleUnnamed: string }).ruleUnnamed,
    triggerWhat: what,
    legNames: triggerLegNamesOf(origin),
    scenarioNames: scenarioNamesOf(readingScenarioIds, reading?.scenarios ?? {})
  }
}

/** 时间轴那一行要的「发生了什么」名字：与详情同一个 builder，只是词条来源是本行的 `text`。 */
export function triggerLinePlainOf(
  text: Readonly<Record<string, unknown>>,
  language: string
): Readonly<{ names: TriggerNoteNames; locale: string; ruleTable: Readonly<Record<string, string>> }> {
  return {
    names: triggerNoteNamesOf(
      text.triggerOrigin as Readonly<Record<string, unknown>>,
      (text as { reading?: { scenarios?: Readonly<Record<string, string>> } }).reading,
      language
    ),
    locale: language,
    ruleTable: marketStateRuleNamesOf(language)
  }
}
