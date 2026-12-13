/**
 * 「生成帖子」推送的两语文案（2026-12-13）。
 *
 * 为什么单独成文件而不是写在推送代码里：可见文案零字面量（质量红线），
 * 且**「【测试】」这个小标必须走文案表**——用户要求手机上能一眼分清真假，
 * Chief 也要求这个标不许写死在逻辑里。
 *
 * 键与句子都在这里，两语各一份；占位符只有 `{title}` / `{who}` / `{step}`。
 */
export type PostGenerationNotificationCopy = Readonly<{
  /** 标题前缀：标明这一条是测试跑出来的。 */
  testBadge: string
  generatedTitle: string
  failedTitle: string
  /** 正文第一行：这是测试链路，稿子没真发出去。 */
  testNote: string
  reviewLabel: string
  stuck: string
  reasonGenerated: string
  reasonFailed: string
}>

export const POST_GENERATION_NOTIFICATION_COPY: Readonly<Record<'zh-CN' | 'en-US', PostGenerationNotificationCopy>> = Object.freeze({
  'zh-CN': Object.freeze({
    testBadge: '【测试】',
    generatedTitle: '帖子已生成 · {title}',
    failedTitle: '生成帖子失败 · {title}',
    testNote: '测试链路，未真正发布。',
    reviewLabel: '审稿：',
    stuck: '卡在 {who}（{step}）',
    reasonGenerated: '你刚点了「生成帖子」（测试链路，稿子未真正发布）',
    reasonFailed: '你刚点了「生成帖子」（测试链路，见卡点）'
  }),
  'en-US': Object.freeze({
    testBadge: '[Test] ',
    generatedTitle: 'Post generated · {title}',
    failedTitle: 'Post generation failed · {title}',
    testNote: 'Test line — the draft was not actually published.',
    reviewLabel: 'Review: ',
    stuck: 'Stopped at {who} ({step})',
    reasonGenerated: 'You just ran “Generate post” (test line; the draft was not published)',
    reasonFailed: 'You just ran “Generate post” (test line; see where it stopped)'
  })
})

/** 只有这三个占位符；未知的 `{...}` 原样留着（不静默吞掉缺参）。 */
export function fillPostGenerationCopy(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => vars[name] ?? whole)
}
