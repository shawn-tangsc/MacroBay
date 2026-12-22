import type { AppLanguage } from '@platform/settings/schema/appSettings'

/** 设置中心自己的家具文案（与业务无关；模块设置面的名称与标题仍来自各能力 manifest）。 */
export type SettingsHubTextKey =
  | 'settingsHub.title'
  | 'settingsHub.generalGroup'
  | 'settingsHub.modulesGroup'
  | 'settingsHub.sources'
  | 'settingsHub.runLog'
  | 'settingsHub.aiAnalysis'
  | 'settingsHub.aiAnalysisTitle'
  | 'settingsHub.aiAnalysisEnabled'
  | 'settingsHub.aiAnalysisEnabledHint'
  | 'settingsHub.aiAnalysisSaveFailed'
  | 'settingsHub.save'
  | 'settingsHub.saving'
  | 'settingsHub.loading'
  | 'settingsHub.discardTitle'
  | 'settingsHub.discardBody'
  | 'settingsHub.discardConfirm'
  | 'settingsHub.discardCancel'

const ZH_CN: Record<SettingsHubTextKey, string> = {
  'settingsHub.title': '设置',
  'settingsHub.generalGroup': '通用设置',
  'settingsHub.modulesGroup': '模块设置',
  'settingsHub.sources': '数据源',
  'settingsHub.runLog': '运行日志',
  'settingsHub.aiAnalysis': 'AI 分析',
  'settingsHub.aiAnalysisTitle': 'AI 分析设置',
  'settingsHub.aiAnalysisEnabled': '开启 AI 分析',
  'settingsHub.aiAnalysisEnabledHint': '关闭后不再自动分析，也不会调用模型。',
  'settingsHub.aiAnalysisSaveFailed': '保存失败，请重试。',
  'settingsHub.save': '保存',
  'settingsHub.saving': '保存中…',
  'settingsHub.loading': '正在加载',
  'settingsHub.discardTitle': '有未保存的改动',
  'settingsHub.discardBody': '离开后这些改动会丢失。',
  'settingsHub.discardConfirm': '丢弃改动',
  'settingsHub.discardCancel': '继续编辑'
}

const EN_US: Record<SettingsHubTextKey, string> = {
  'settingsHub.title': 'Settings',
  'settingsHub.generalGroup': 'General',
  'settingsHub.modulesGroup': 'Modules',
  'settingsHub.sources': 'Data sources',
  'settingsHub.runLog': 'Run log',
  'settingsHub.aiAnalysis': 'AI analysis',
  'settingsHub.aiAnalysisTitle': 'AI analysis settings',
  'settingsHub.aiAnalysisEnabled': 'Enable AI analysis',
  'settingsHub.aiAnalysisEnabledHint': 'When off, nothing is analysed automatically and no model is called.',
  'settingsHub.aiAnalysisSaveFailed': 'Could not save. Retry.',
  'settingsHub.save': 'Save',
  'settingsHub.saving': 'Saving…',
  'settingsHub.loading': 'Loading',
  'settingsHub.discardTitle': 'Unsaved changes',
  'settingsHub.discardBody': 'Leaving will discard these changes.',
  'settingsHub.discardConfirm': 'Discard changes',
  'settingsHub.discardCancel': 'Keep editing'
}

const COPY: Record<AppLanguage, Record<SettingsHubTextKey, string>> = { 'zh-CN': ZH_CN, 'en-US': EN_US }

export function resolveSettingsHubText(language: AppLanguage, key: SettingsHubTextKey): string {
  return COPY[language]?.[key] ?? ZH_CN[key]
}
