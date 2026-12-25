import type { SourceCatalogReader } from '@capabilities/data-sources'
import { createSourceCatalog, currentSourceRegistry } from '@capabilities/data-sources/browser'
import { analysisProfileTexts } from '@capabilities/briefing/browser'
import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch,
  AnalysisValidateContext,
  AnalysisValidationVerdict
} from '@platform/ai/analysis-run/contracts/hooks'

import type { NewsLanguage } from '../contracts/newsLanguage'
import { intelligenceAnalysisVocabulary } from './analysisVocabulary'
import { newsAnalysisSigningAuthor } from './newsAnalysisAuthors'
import { NEWS_ANALYSIS_PROMPT_VERSION, NEWS_ANALYSIS_SKILL_VERSION } from './newsAnalysisLine'
import {
  newsOutputContractExtension,
  newsOutputShapeSection,
  newsSentimentDomainRules
} from './newsAnalysisPrompt'
import { newsPromptSlicePolicy } from './newsPromptSlice'
import { validateNewsInterpretation } from './newsValidation'

/**
 * intelligence 第 3 批 base 钩子的已实现部分：
 * `matchTrigger` / `buildPrompt` / `validateOutput`（身份 `intelligence/news/news-sentiment`）。
 *
 * `buildSnapshot` 在 `newsSentimentSnapshot.ts`（§4.1.14 裁定 C，运行时由
 * `configureIntelligenceRuntime(ports)` 注入一次）。
 */

export const INTELLIGENCE_NEWS_PROFILE_ID = 'news-sentiment'

/** 新闻 / 判读相关触发前缀：自动信号键与手动按条解读键（钩子贡献与工作记录归属共用一份）。 */
export const INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX = 'signal.news-sentiment.'
export const INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY = 'news.manual'

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

export const newsSentimentReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(intelligenceAnalysisVocabulary.metric),
  caveat: localizedZh(intelligenceAnalysisVocabulary.caveat)
})

/**
 * 触发门闸：只认新闻身份（`analysisKind === 'news'` 或 `news.*` 键，与产品 canonical
 * 身份表一致）。`signal.news-sentiment.*` 的 canonical 身份是
 * `intelligence/market/news-sentiment`，不在这里认领。
 */
export function matchNewsSentimentTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  const triggerKey = input.triggerKey.trim()
  const isNews = input.analysisKind === 'news' || triggerKey.startsWith('news.')
  if (!isNews) return undefined
  return Object.freeze({
    capabilityId: 'intelligence',
    analysisKind: 'news',
    analysisId: INTELLIGENCE_NEWS_PROFILE_ID,
    profileId: INTELLIGENCE_NEWS_PROFILE_ID,
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
  })
}

function sliceSection(): string {
  return [
    `只发这条新闻用得上的读数：触发事实、这条新闻自己证据下的全部事实、最新盘面读数最多 ${newsPromptSlicePolicy.maximumMarketFacts} 条、离 asOf 最近的日历事实最多 ${newsPromptSlicePolicy.maximumCalendarFacts} 条（盘面读数正常至少 ${newsPromptSlicePolicy.minimumMarketFacts} 条）。`,
    `发出去的读数快照期望不超过 ${newsPromptSlicePolicy.expectedMaximumBytes} 字节；读数清单只在第一条消息里出现一次。`,
    '切片只决定发哪些给模型，校验仍按整份快照判。'
  ].join('\n')
}

function profileSection(author: Readonly<{
  agentId: string
  roleTitle: Readonly<{ 'zh-CN': string; 'en-US': string }>
}>): string {
  return [
    `档位：${INTELLIGENCE_NEWS_PROFILE_ID}（单条新闻解读）`,
    `提示词版本：${NEWS_ANALYSIS_PROMPT_VERSION}；技能版本：${NEWS_ANALYSIS_SKILL_VERSION}`,
    `署名角色：${author.agentId}（${author.roleTitle['zh-CN']}）`,
    '生产路径是逐问纯文本解读（发生了什么 / 影响哪个市场 / 哪几条读数印证或否证 / 何时失效 / 谁最关心 / 经济影响 / 是否转深评）；结构化回放走同一份输出契约。'
  ].join('\n')
}

/**
 * 提示词材料：档位/版本 + profile 导读 + 领域规则 + 领域输出扩展 + 切片口径。
 *
 * §4.1.15 S2 收口：不复制平台共享骨架/角色声明/输出语言指令；不把整份 schema JSON 再塞进
 * `outputContract`（只交新闻领域扩展；字段结构示例在 sections 的 `output` 段）。
 */
export async function buildNewsSentimentPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const author = newsAnalysisSigningAuthor(input.run)
  if (author === undefined) throw new Error('analysis-author-not-registered')
  const language: NewsLanguage = (await input.getLanguage?.()) ?? 'zh-CN'
  const profileGuide = analysisProfileTexts['07-news-sentiment.md']
  if (profileGuide === undefined || profileGuide.trim().length === 0) {
    throw new Error('analysis-profile-text-missing')
  }
  return Object.freeze({
    profileId: INTELLIGENCE_NEWS_PROFILE_ID,
    promptVersion: NEWS_ANALYSIS_PROMPT_VERSION,
    skillVersion: NEWS_ANALYSIS_SKILL_VERSION,
    outputSchemaVersion: 1,
    systemRules: Object.freeze([...newsSentimentDomainRules(language)]),
    sections: Object.freeze([
      Object.freeze({ id: 'guide', text: profileGuide }),
      Object.freeze({ id: 'profile', text: profileSection(author) }),
      Object.freeze({ id: 'output', text: newsOutputShapeSection() }),
      Object.freeze({ id: 'slices', text: sliceSection() })
    ]),
    outputContract: newsOutputContractExtension(language),
    readableNames: newsSentimentReadableNames
  })
}

/**
 * 校验器只在算身份行显示名时用目录读口；这份快照目录把事实里已经带有的
 * `sourceLabel`（仅当它不是内部 id 时）还给身份行。空的读口不是第二份源目录：
 * 身份行不参与本层的判定结果，真正展示名仍由产品装配注入的目录决定。
 */
function snapshotSourceCatalog(snapshot: AnalysisValidateContext['snapshot']): SourceCatalogReader {
  const labels = new Map<string, string>()
  for (const fact of snapshot.facts ?? []) {
    if (fact.sourceLabel && fact.sourceLabel !== fact.sourceId) labels.set(fact.sourceId, fact.sourceLabel)
  }
  for (const ref of snapshot.evidenceRefs ?? []) {
    if (ref.sourceLabel && ref.sourceLabel !== ref.sourceId) labels.set(ref.sourceId, ref.sourceLabel)
  }
  let registryCatalog: ReturnType<typeof createSourceCatalog> | undefined
  return {
    get: (sourceId: string) => {
      const displayName = labels.get(sourceId)
      if (displayName !== undefined) return { displayName } as never
      // 快照只带来源 id 时按 data-sources 已配置的源注册表取展示名（与产品旧校验同一份目录；
      // 未配置（独立单测）就退回 undefined，行为与旧路径一致）。
      try {
        registryCatalog ??= createSourceCatalog(currentSourceRegistry().sourceCatalogEntries)
        const entry = registryCatalog.get(sourceId)
        return entry === undefined ? undefined : ({ ...entry, displayName: entry.displayName } as never)
      } catch {
        return undefined
      }
    },
    list: () => {
      try {
        registryCatalog ??= createSourceCatalog(currentSourceRegistry().sourceCatalogEntries)
        return registryCatalog.list() as never
      } catch {
        return []
      }
    }
  }
}

/**
 * 输出领域校验：只调能力内 `validateNewsInterpretation`（形状/引用/百分数出处），
 * 不写句式或词表闸。与产品过渡基座返回的 verdict 字段一致。
 */
export async function validateNewsSentimentOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict<unknown>> {
  const language: NewsLanguage = (await input.getLanguage?.()) ?? 'zh-CN'
  const result = validateNewsInterpretation(JSON.stringify(input.output), input.snapshot as never, {
    catalog: snapshotSourceCatalog(input.snapshot),
    timeZone: input.timeZone,
    proseLanguage: language
  })
  if (result.ok) {
    return Object.freeze({
      ok: true,
      output: result.value,
      redactions: result.redactions,
      // 新闻领域内容判据自 2026-12-09 起就不拦稿（`unchecked` 记录、正文照发），首轮已是
      // 终态；平台约定的第二次校验（`settleContent: true`）把这份注记作为 `contentNotes`
      // 带出，首轮不带（平台契约：第一次校验不应返回 contentNotes）。
      ...(input.settleContent === true && result.unchecked.length > 0
        ? { contentNotes: result.unchecked }
        : {})
    })
  }
  return Object.freeze({
    ok: false,
    errorCode: result.errorCode,
    detailCode: result.detail ?? result.rule ?? result.errorCode,
    ...(result.rule === undefined ? {} : { rule: result.rule }),
    ...(result.detail === undefined ? {} : { detail: result.detail })
  })
}
