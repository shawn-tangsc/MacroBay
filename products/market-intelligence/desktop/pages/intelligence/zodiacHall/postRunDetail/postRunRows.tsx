import type { ReactElement, ReactNode } from 'react'

import type { MissingKind } from './postRunDetailModel'
import { POST_RUN_TEXT } from './postRunDetailText'

/**
 * 抽屉里的**行与值**（2026-12-12）：字段＝「标签：值」，缺了画「未记录」。
 *
 * 两条不许破的：
 * 1. **两种「未记录」不许合并**——缺字段与这一单没记长得不一样，悬停各给一句原因；
 * 2. **这里不出成句文字**：除帖子正文与记录原文外，全是名词短语。
 *
 * 「未记录」的悬停说明用原生 `title`：平台 `Tooltip` 一屏挂二十个就是二十个浮层；
 * 登记「组件表达不了：行内悬停提示用原生 title」。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

export function Unrecorded(input: Readonly<{ kind: MissingKind; resolveText: Resolve }>): ReactElement {
  return (
    <span
      className="post-run__unrec"
      data-kind={input.kind}
      title={input.resolveText(POST_RUN_TEXT.unrecordedWhy[input.kind])}
    >
      {input.resolveText(POST_RUN_TEXT.unrecorded)}
    </span>
  )
}

/** 一行「标签：值」；没有值时画未记录小牌，不省略。 */
export function Row(input: Readonly<{
  labelKey: string
  value: Readonly<{ state: 'recorded'; value: string }> | Readonly<{ state: 'missing'; missing: MissingKind }>
  resolveText: Resolve
}>): ReactElement {
  const text = input.resolveText
  return (
    <div className="post-run__kv">
      <span className="post-run__k">{text(input.labelKey)}</span>
      <span className="post-run__v">
        {input.value.state === 'recorded'
          ? input.value.value
          : <Unrecorded kind={input.value.missing} resolveText={text} />}
      </span>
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
