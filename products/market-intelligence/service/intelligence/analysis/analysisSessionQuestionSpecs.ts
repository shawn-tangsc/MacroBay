import type { SessionOpenQuestion } from './analysisSessionDialoguePrototype'
import type { SessionQuestionFamily, SessionQuestionSpec } from './analysisSessionProfiles'

/**
 * 「一份题面 + 每问读数白名单」→ 档位配置里的问题列表。
 *
 * 从 `analysisSessionProfiles` 抽出来（2026-12-08）：那份文件已到 500 行体积门禁，
 * 而加一档配置就要复用这段映射。**只做映射，不含任何档位自己的数字**。
 *
 * 与 `analysisSessionProfiles` 之间只有类型依赖（`import type`），运行时不回指，不成环。
 */
export function specsOf(
  questions: readonly SessionOpenQuestion[],
  metrics: Readonly<Record<string, readonly string[]>>,
  fatal: readonly string[],
  recentEvents: readonly string[] = [],
  families: Readonly<Record<string, SessionQuestionFamily>> = {},
  /** 每问只许引用哪些标的（按事实 `subject` 精确匹配）；缺席＝不过滤。 */
  subjects: Readonly<Record<string, readonly string[]>> = {}
): readonly SessionQuestionSpec[] {
  return questions.map((question) => {
    const family = families[question.id]
    return {
      id: question.id,
      zh: question.zh,
      en: question.en,
      shape: question.id === 'chip' ? 'chip-line' as const : question.id === 'plan' ? 'prose-plus-two-lines' as const : 'prose' as const,
      fatal: fatal.includes(question.id),
      metrics: metrics[question.id] ?? [],
      ...(recentEvents.includes(question.id) ? { recentEvents: true } : {}),
      ...(family === undefined ? {} : { family }),
      ...(subjects[question.id] === undefined ? {} : { subjects: subjects[question.id]! })
    }
  })
}
