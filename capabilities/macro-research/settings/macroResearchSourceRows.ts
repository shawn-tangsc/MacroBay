import type { SourcesSourceRowsPort } from '@capabilities/data-sources'

/**
 * 共享行控件（`cellRow`）要的锚点端口：属性名与旧产品设置页逐值相同，
 * 只为同一份旧 DOM 契约（`data-setting-key` 等）在包里不断掉。
 */
export const MACRO_RESEARCH_SOURCE_ROWS: SourcesSourceRowsPort = Object.freeze({
  templates: Object.freeze({
    enabled: 'setting:sources.enabled@<sourceId>',
    collectionPreset: 'setting:sources.collection-preset@<sourceId>'
  } as const),
  view: () => ({ descriptor: {}, value: undefined, visible: true }),
  attributes: (template: string, sourceId: string) => ({
    'data-setting-key': template.replace('<sourceId>', sourceId),
    'data-setting-template': template,
    'data-source-row': sourceId
  })
})
