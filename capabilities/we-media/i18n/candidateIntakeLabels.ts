/**
 * 按钮自动投料写入候选的提供方/来源标签（中英两套；按当前界面语言取词，不写死中文）。
 * 写入后是候选记录里的数据字段（provider_label / source_label）。
 */
export const candidateIntakeLabels = {
  'zh-CN': { providerLabel: '用户', sourceLabel: '新闻库' },
  'en-US': { providerLabel: 'User', sourceLabel: 'News library' }
} as const

export function candidateIntakeLabelsOf(language: 'zh-CN' | 'en-US'): Readonly<{ providerLabel: string; sourceLabel: string }> {
  return candidateIntakeLabels[language] ?? candidateIntakeLabels['zh-CN']
}
