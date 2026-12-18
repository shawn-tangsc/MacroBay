import type { ReactElement, ReactNode } from 'react'

import type { MissingKind } from './postRunDetailModel'

/**
 * 抽屉里的**行与值**（2026-12-12）：字段＝「标签：值」，**没有值就整行不画**。
 *
 * 用户口径：未记录的不显示——不摆一屏虚线框/「未记录」，全都没记录时由外层说一句「数据未上报」。
 * 这里不出成句文字：除帖子正文与记录原文外，全是名词短语。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

/** 一行「标签：值」；没有值就返回 null（整行不画）。 */
export function Row(input: Readonly<{
  labelKey: string
  value: Readonly<{ state: 'recorded'; value: string }> | Readonly<{ state: 'missing'; missing: MissingKind }>
  resolveText: Resolve
}>): ReactElement | null {
  if (input.value.state !== 'recorded') return null
  return (
    <div className="post-run__kv">
      <span className="post-run__k">{input.resolveText(input.labelKey)}</span>
      <span className="post-run__v">{input.value.value}</span>
    </div>
  )
}

/** 一行「小标签 + 一串值」（大纲六步、三拍、五段用它）；标签是数据，已解析好再传。 */
export function SubRow(input: Readonly<{ label: ReactNode; children: ReactNode }>): ReactElement {
  return (
    <span className="post-run__sub">
      <span className="post-run__sub-k">{input.label}</span>
      <span className="post-run__sub-v">{input.children}</span>
    </span>
  )
}
