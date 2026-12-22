/**
 * 日报设置面自己的两语文案（随 S8 从产品文案表迁入能力包）。
 *
 * 键空间是本包自己的 `briefingSettings.*`，只经 `resolveBriefingSettingsText` 查表：
 * 未知键返回空串（与产品解析器同一条），不把键名念给读屏用户。产品旧抽屉本轮不删旧屏，
 * 产品 `productText` 里的同句副本按 S9 由文案表 owner 清理（本批不改共享表）。
 */
import { dailyBriefingGenerationGrid } from '../contracts/dailyBriefingPolicy'

export const briefingSettingsText = {
  'zh-CN': {
    generationGridHint: '可选时刻：全天每 {step} 分钟一档（{first}–{last}，共 {count} 档）',
    periodDialog: {
      title: '添加一期',
      hint: '每一期只写一种语言；同一时刻的中英两版是两期，各占一行。',
      generationTime: '生成时刻',
      windowHours: '统计窗口',
      language: '语言',
      windowValue: '{hours} 小时',
      conflict: '与已有的一期重复：{time} · {window} · {language}。请改其中一项。',
      invalid: '这一期的取值无效，请重新选择。',
      cancel: '取消',
      save: '保存',
      saving: '保存中…'
    },
    history: { languages: { 'zh-CN': '中文', 'en-US': '英文' } },
    settings: {
      periods: {
        timeValue: '每天 {time}',
        windowValue: '最近 {hours} 小时',
        label: '第 {index} 期',
        meta: '每天 {time} 生成 · 截至 {time} 的最近 {hours} 小时 · 主语言 {language}',
        add: '添加一期',
        empty: '还没有设置任何一期',
        emptyHint: '每一期各有自己的生成时间、统计窗口和语言；加一期之后，它会在到点时自动生成。',
        loading: '正在读期配置…',
        loadFailed: '期配置没读出来，重试一次。',
        retryLoad: '再读一次',
        saveFailed: '这一期没存上，再试一次。',
        editRow: '编辑第 {index} 期',
        deleteRow: '删除第 {index} 期',
        deleteTitle: '删除第 {index} 期？',
        deleteBody: '删掉的是这一期的**排期**：明天起不再自动生成。已经生成的日报不受影响，还能看。',
        deleteConfirm: '删除',
        removeFailed: '这一期没删掉，再试一次。',
        autoLabel: '自动生成',
        autoRegistered: '每天到点自动跑',
        autoNotRegistered: '每天到点不会自动跑，可以手动生成',
        autoUnknown: '未知',
        autoUnknownReason: '排期注册状态没读到，所以这里显示未知；这不等于没有注册。',
        autoRetry: '重试读取排期注册状态',
        language: '生成语言',
        languageFollow: '{language}（跟随界面语言）',
        languageFallback: '{language}（按界面语言显示）',
        languageUnsupported: '你的界面语言是{language}，这份日报用英语呈现。',
        cost: '这一期会写作 {count} 次（主语言 1 次 + 附加语言 {extra} 次），慢一倍。',
        costLabel: '成本说明'
      },
      languageNames: { 'zh-CN': '中文', 'en-US': '英文' }
    },
    aiSettings: {
      webSearchNeedsSetup: '无法开启：请先在 设置 → 网页搜索 → 供应商 配置并启用搜索源。',
      webSearchBannerUnsupported: '当前模型不支持内置搜索，补查将走平台 Web Search',
      webSearchBannerBothDetails: '补查需要已配置并启用的搜索源（设置 → 网页搜索 → 供应商）；当前模型也不支持内置搜索，配置好之后补查将走平台 Web Search。',
      webSearchBannerConfigure: '去配置',
      webSearchBannerProviders: '去网页搜索供应商',
      webSearchUnsupported: '当前模型不支持 Anthropic 内置搜索；补查将使用平台 Web Search（需已启用搜索源）。网页搜索供应商属于平台设置，请到设置里改。',
      webSearchOff: '日报未授权 WebSearch',
      webSearchOffHint: '若 Web Search 源已配置，点“去授权”打开日报 AI 设置开启；若未配置，先到 设置 → 网页搜索 → 供应商 配置。',
      loading: '正在读取设置…',
      enabled: '使用 AI 编辑',
      webSearch: '允许补查缺失结论',
      researchMode: '补查方式',
      researchModePlatform: '平台 Web Search',
      goWebSearchProviders: '去搜索供应商',
      loadFailed: '设置没读到，请重试。',
      failed: '保存失败，请重试',
      goEnable: '去授权',
      enabledHint: '默认由卯兔的 DSH 会话决定模型；关掉只保留事实层。',
      webSearchHint: '仅在本地缺少高影响事件结论时搜索；来源/时间写入日报，截止到本期生成时间。'
    },
    settingsDrawer: {
      open: '日报设置',
      title: '日报设置',
      sections: { generation: '生成', ai: 'AI 编辑' },
      sectionFailed: { generation: '生成设置未保存', ai: 'AI 编辑未保存' },
      saveFailed: '保存失败：{sections}'
    },
    generationSettings: {
      open: '生成设置',
      title: '日报生成设置',
      generationTime: '生成时间',
      manualUtcNote: '时区无效，手动生成会按 UTC 时刻生成。',
      windowHours: '统计窗口',
      note: '保存后从下一份日报生效；已生成的版次保留当时的窗口和截止时间，不回溯改写。',
      noteLabel: '生效说明',
      retry: '重试',
      save: '保存',
      saving: '保存中…',
      cancel: '取消',
      loading: '正在读取设置…',
      failed: '保存失败，请重试'
    }
  },
  'en-US': {
    generationGridHint: 'Available times: every {step} minutes around the clock ({first}–{last}, {count} slots)',
    periodDialog: {
      title: 'Add an issue',
      hint: 'Each issue writes one language; the Chinese and English editions of the same moment are two issues.',
      generationTime: 'Generation time',
      windowHours: 'Window',
      language: 'Language',
      windowValue: '{hours} hours',
      conflict: 'This duplicates an existing issue: {time} · {window} · {language}. Change one of them.',
      invalid: 'One of these values is not valid; choose again.',
      cancel: 'Cancel',
      save: 'Save',
      saving: 'Saving…'
    },
    history: { languages: { 'zh-CN': 'Chinese', 'en-US': 'English' } },
    settings: {
      periods: {
        timeValue: 'Daily at {time}',
        windowValue: 'Last {hours} hours',
        label: 'Edition {index}',
        meta: 'Runs daily at {time} · last {hours} hours to {time} · primary language {language}',
        add: 'Add an edition',
        empty: 'No period is set up yet',
        emptyHint: 'Each period has its own generation time, window and language. Once you add one, it generates on schedule.',
        loading: 'Reading period configuration…',
        loadFailed: 'Could not read the period configuration. Try again.',
        retryLoad: 'Read again',
        saveFailed: 'That period was not saved. Try again.',
        editRow: 'Edit period {index}',
        deleteRow: 'Delete period {index}',
        deleteTitle: 'Delete period {index}?',
        deleteBody: 'This removes the **schedule**: it will not generate automatically from tomorrow. Editions already generated are kept and stay readable.',
        deleteConfirm: 'Delete',
        removeFailed: 'That period was not removed. Try again.',
        autoLabel: 'Auto-generation',
        autoRegistered: 'Runs on its own every day',
        autoNotRegistered: 'Will not run on its own; you can generate it by hand',
        autoUnknown: 'Unknown',
        autoUnknownReason: 'The schedule registration could not be read, so this says unknown; that is not the same as not registered.',
        autoRetry: 'Read the schedule registration again',
        language: 'Edition language',
        languageFollow: '{language} (follows the interface)',
        languageFallback: '{language} (shown in the interface language)',
        languageUnsupported: 'Your interface is {language}; this brief is shown in English.',
        cost: 'This edition will be written {count} times (1 primary + {extra} extra), roughly twice as slow.',
        costLabel: 'What this costs'
      },
      languageNames: { 'zh-CN': 'Chinese', 'en-US': 'English' }
    },
    aiSettings: {
      webSearchNeedsSetup: 'Cannot enable: configure and enable a provider under Settings → Web Search → Providers first.',
      webSearchBannerUnsupported: 'This model has no built-in search; research will use the platform Web Search',
      webSearchBannerBothDetails: 'Research needs a configured, enabled search provider (Settings → Web Search → Providers). This model also has no built-in search, so once configured, research will use the platform Web Search.',
      webSearchBannerConfigure: 'Configure it',
      webSearchBannerProviders: 'Open web-search providers',
      webSearchUnsupported: 'This model does not support Anthropic built-in web search; research will use the platform Web Search (a configured provider is required). Web-search providers are a platform setting — change them in Settings.',
      webSearchOff: 'WebSearch is not authorized for the brief',
      webSearchOffHint: 'If the source is configured, open Brief AI settings to authorize it; otherwise configure a provider under Settings → Web Search → Providers first.',
      loading: 'Reading settings…',
      enabled: 'Use AI editing',
      webSearch: 'Allow missing-conclusion research',
      researchMode: 'Research via',
      researchModePlatform: 'Platform web search',
      goWebSearchProviders: 'Open search providers',
      loadFailed: 'Could not read the settings. Try again.',
      failed: 'Save failed — try again',
      goEnable: 'Authorize',
      enabledHint: "Decided by Rabbit's DSH session by default; turn it off to keep only the fact layer.",
      webSearchHint: "Only when a high-impact conclusion is missing; sources/time are cited and capped at this edition's generation time."
    },
    settingsDrawer: {
      open: 'Brief settings',
      title: 'Brief settings',
      sections: { generation: 'Generation', ai: 'AI editing' },
      sectionFailed: { generation: 'Generation settings were not saved', ai: 'AI editing was not saved' },
      saveFailed: 'Save failed: {sections}'
    },
    generationSettings: {
      open: 'Generation settings',
      title: 'Brief generation settings',
      generationTime: 'Generation time',
      manualUtcNote: 'Automatic generation is paused; a manual run uses the UTC time.',
      windowHours: 'Statistics window',
      note: 'Applies from the next brief. Editions that already exist keep the window and cutoff they were generated with.',
      noteLabel: 'When this applies',
      retry: 'Retry',
      save: 'Save',
      saving: 'Saving…',
      cancel: 'Cancel',
      loading: 'Reading settings…',
      failed: 'Save failed — try again'
    }
  }
}

export type BriefingSettingsLanguage = keyof typeof briefingSettingsText
export type BriefingSettingsText = typeof briefingSettingsText['zh-CN']

/** 键前缀：调用点只写 `briefingSettings.<路径>`，解析器在同名根下查表。 */
export const BRIEFING_SETTINGS_KEY_PREFIX = 'briefingSettings.'

function leafOf(text: BriefingSettingsText, key: string): string | undefined {
  if (!key.startsWith(BRIEFING_SETTINGS_KEY_PREFIX)) return undefined
  let node: unknown = text
  for (const part of key.slice(BRIEFING_SETTINGS_KEY_PREFIX.length).split('.')) {
    if (typeof node !== 'object' || node === null) return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : undefined
}

/** 点分键 → 句子；未知键、或占位符缺参时返回空串（与产品解析器同一条，不回退成键名）。 */
export function resolveBriefingSettingsText(
  language: BriefingSettingsLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = leafOf(briefingSettingsText[language], key)
  if (template === undefined) return ''
  if (params === undefined) return template
  let missing = false
  const sentence = template.replace(/\{(\w+)\}/g, (_whole, name: string) => {
    const value = params[name]
    if (value === undefined || value === '') {
      missing = true
      return ''
    }
    return String(value)
  })
  return missing ? '' : sentence
}

/** 绑定一种语言，给平台组件（`Popover` / `IconButton` / `Modal`）的 `resolveText` 用。 */
export function briefingSettingsResolver(
  language: BriefingSettingsLanguage
): (key: string, params?: Readonly<Record<string, string | number>>) => string {
  return (key, params) => resolveBriefingSettingsText(language, key, params)
}

/** 生成时刻档位说明：四个数字取自策略表，不手写第二份。 */
export function briefingGenerationGridHint(text: BriefingSettingsText): string {
  return text.generationGridHint
    .replace('{first}', dailyBriefingGenerationGrid.first)
    .replace('{last}', dailyBriefingGenerationGrid.last)
    .replace('{count}', String(dailyBriefingGenerationGrid.count))
    .replace('{step}', String(dailyBriefingGenerationGrid.stepMinutes))
}
