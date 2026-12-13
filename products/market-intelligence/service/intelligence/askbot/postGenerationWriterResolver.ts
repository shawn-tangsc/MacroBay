/**
 * 写手占位替换的状态机（2026-12-14 真机修）：
 * 「本单写手」那几步要换成真名，但**认不出时不许静默兜底并冻结**——那是五步全错、催办催错人的来源。
 *
 * 规则（与 `postGenerationWriter` 的认人顺序配套）：
 * 1. 第 0 步还没交 → 返回 undefined（保持占位，谁说话都不算这一棒）；
 * 2. 认出写手（先名字、再版面词）→ 换成真名，解析一次冻结（同一单不许换人）；
 * 3. 认不出 → **不冻结**，群里问一次版面（同一单只问一次）；
 * 4. 问过 `askTimeoutMs`（生产 60 秒）仍认不出 → 按快讯兜底，留痕 `style-defaulted`，
 *    并在群里说清「按快讯兜的」（兜底必须可见，不假装认出来了）。
 *
 * 单独成文件：工作流主文件贴着 500 行门禁，而这里是一段可单测的状态机。
 */
import type { HostRoomClient } from '@platform/desktop/main/bypassEmbed/bypassEmbedHostRooms'
import type { GroupTaskMember, GroupTaskRun, GroupTaskStepSpec } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { WRITER_ASK_TEXT, WRITER_FALLBACK_TEXT, defaultWriterPick, writerPickOf } from './postGenerationWriter'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export type PostGenerationWriterResolver = Readonly<{
  /** 运行时的 `resolveActor` 钩子：返回 undefined＝还认不出（保持占位）。 */
  resolve(spec: GroupTaskStepSpec, run: GroupTaskRun): GroupTaskMember | undefined
}>

export function createWriterResolver(input: Readonly<{
  rooms: Pick<HostRoomClient, 'postMessage'>
  log?: LogFn
  /** 问过版面多久仍认不出就兜底（生产 60 秒；用例注入小值）。 */
  askTimeoutMs?: number
  now?: () => number
}>): PostGenerationWriterResolver {
  const now = input.now ?? (() => Date.now())
  let pickedLogged = false
  let asked = false
  let askedAt = 0
  let fallbackAnnounced = false
  return {
    resolve(_spec, run) {
      const initial = (run.steps.find((step) => step.index === 0)?.data ?? '').trim()
      if (initial === '') return undefined
      const pick = writerPickOf(initial)
      if (pick !== undefined) {
        if (!pickedLogged) {
          pickedLogged = true
          // 留「从哪句认出来的」：名字命中还是版面词命中（反查认人为什么这么认）。
          input.log?.('info', 'post-generation-writer-picked', { writer: pick.short, source: pick.source })
        }
        return { id: '', name: pick.name }
      }
      if (!asked) {
        asked = true
        askedAt = now()
        input.log?.('warn', 'post-generation-writer-unrecognized', { asked: true })
        void Promise.resolve(input.rooms.postMessage({ sessionId: run.roomId, text: WRITER_ASK_TEXT })).catch(() => undefined)
        return undefined
      }
      if (now() - askedAt < (input.askTimeoutMs ?? 60_000)) return undefined
      const fallback = defaultWriterPick()
      if (!pickedLogged) {
        pickedLogged = true
        input.log?.('info', 'post-generation-style-defaulted', {
          plan: '快讯',
          writer: fallback.short,
          reason: '初判没认出写手与版面，问过版面仍认不出'
        })
      }
      if (!fallbackAnnounced) {
        fallbackAnnounced = true
        void Promise.resolve(input.rooms.postMessage({ sessionId: run.roomId, text: WRITER_FALLBACK_TEXT })).catch(() => undefined)
      }
      return { id: '', name: fallback.name }
    }
  }
}
