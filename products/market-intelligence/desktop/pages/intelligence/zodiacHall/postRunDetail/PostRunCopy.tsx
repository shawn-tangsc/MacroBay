import { Copy } from 'lucide-react'
import type { ReactElement } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { useToast } from '@platform/ui/components/toast'

import { POST_RUN_TEXT } from './postRunDetailText'

/**
 * 「复制」这一颗（2026-12-12）：复制**标题＋空行＋正文**（发出去的那一整篇），成功后给一次
 * 「已复制」轻提示；失败说「复制失败」，不静默。
 *
 * 单独一个组件是因为它现在的位置在**标题行最右**，而同一屏只许出现一颗复制——
 * 谁要放它，就只在这里放。
 */
type Resolve = (key: string, params?: Record<string, string | number>) => string

export function PostRunCopyButton(input: Readonly<{
  post: Readonly<{ title: string; text: string }> | null
  resolveText: Resolve
}>): ReactElement {
  const toast = useToast()
  const text = input.resolveText

  async function copy(): Promise<void> {
    if (input.post === null) return
    try {
      await navigator.clipboard.writeText(`${input.post.title}\n\n${input.post.text}`)
      toast.success({ titleKey: POST_RUN_TEXT.action.copied, resolveText: text })
    } catch {
      toast.info({ titleKey: POST_RUN_TEXT.action.copyFailed, resolveText: text })
    }
  }

  return (
    <IconButton
      icon={Copy}
      size="sm"
      ariaLabelKey={POST_RUN_TEXT.action.copy}
      resolveText={text}
      disabled={input.post === null}
      onSelect={() => { void copy() }}
    />
  )
}
