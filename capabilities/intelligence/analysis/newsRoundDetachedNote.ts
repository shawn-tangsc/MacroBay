import { analysisDiagnosticLog } from '@platform/ai/analysis-run'

/**
 * 会话切断诊断（Chief 2026-12-13）：第 2 问起，回答若与题面给过的读数名、标题与事实词
 * 一个都不沾，记一行 `MI_NEWS_ROUND_DETACHED`。**只记日志**：不判失败、不重问、不改正文。
 *
 * 从 `newsInterpretationRoundsRun` 抽出（2026-12-20）只为一件事：那个文件贴着 500 行上限，
 * 而这一支自包含、只依赖诊断口。
 */

/** 锚点：读数名与标题/事实里的词（中文取二元组，英文与数字至少 3 个字符）。 */
export function anchorsOf(sources: readonly string[]): ReadonlySet<string> {
  const anchors = new Set<string>()
  for (const source of sources) {
    for (const token of source.split(/[\s·、,，。;；:：/()（）\[\]「」【】%]+/u)) {
      const text = token.trim().toLowerCase()
      if (text === '') continue
      if (/^[a-z0-9.+-]+$/u.test(text)) {
        if (text.length >= 3) anchors.add(text)
        continue
      }
      for (let index = 0; index + 2 <= text.length; index += 1) anchors.add(text.slice(index, index + 2))
    }
  }
  return anchors
}

/**
 * 第 2 问起，回答与题面的读数名/标题/事实词一个都不沾 → 记一行 `MI_NEWS_ROUND_DETACHED`。
 *
 * 这是**诊断不是判据**：不判失败、不重问、不改正文（团队红线：不许用内容判断卡模型输出）。
 * 太短的答案不看（「都不沾」这种本身就没有可对的名词），免得把正常短答错记成切断。
 * 走平台诊断口，`logs/app.log` 才收得到。
 */
export function noteDetachedAnswer(input: Readonly<{ runId: string; index: number; answer: string; anchors: ReadonlySet<string> }>): void {
  // 第 1 问是权重评分、第 2 问是事实摘取：都不是「沿用前文读数」的问，从第 3 问起才判切断。
  if (input.index < 2) return
  const text = input.answer.replace(/\s+/gu, '').toLowerCase()
  if (text.length < 12) return
  if (input.anchors.size === 0) return
  for (const anchor of input.anchors) if (text.includes(anchor)) return
  const line = JSON.stringify({
    marker: 'MI_NEWS_ROUND_DETACHED', runId: input.runId, q: input.index + 1,
    answerChars: input.answer.length, anchors: input.anchors.size
  })
  console.log(line)
  analysisDiagnosticLog()?.('warn', 'news-round-detached', { line })
}
