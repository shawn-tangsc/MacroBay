/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 「DSH 子进程 ready 之后要做的两件事」的唯一入口：**先重置产品 bot 的会话，再建角色**。
 *
 * 为什么单独成文件：装配层（`composition/bypassEmbed.ts`）是受保护接缝，不该继续长；
 * 而这两步有顺序与「每进程一次」的语义，放在能直接读源码复核的地方比散在 onReady 里更可靠。
 *
 * 三条不变量：
 * - **先清后建**：先删掉旧会话（重建 bot），再让 roster 按「缺就建」补齐；
 * - **每进程一次**：子进程崩溃重启会再触发 ready，那时再清一次会抹掉本次启动刚聊出来的东西；
 * - **失败不阻塞启动**：握手/删/建任何一步失败都只记具名日志，窗口与页面照常。
 */

import { ensureDsBotRoster } from './bypassEmbedDsBotRoster'
import { buildRosterRunInput } from './bypassEmbedDsBotRosterInputs'
import { retireRemovedRoleBots } from './bypassEmbedDsBotRetiredRoles'
import { createDshBotPost, resetProductBotSessions } from './bypassEmbedDsBotSessionReset'

export type DsBotStartupOnceDeps = {
  url: string
  dshHome: string
  root: string
  sharedWriting: string
  fetchImpl: typeof fetch
  sessionExists: (botId: string) => boolean
  chiefAvatar?: { dataUrl: string }
  /** 会话目录字节数（报告「删掉的历史有多大」用）；拿不到就不传。 */
  sessionBytes?: (botId: string) => number | undefined
  /** info 档：角色建没建、会话清没清。 */
  log: (event: string, fields?: Record<string, unknown>) => void
  /** warn 档：失败与停手。 */
  warn: (event: string, fields?: Record<string, unknown>) => void
}

/** 同一次应用启动只清一遍会话（子进程崩溃重启不算新的一次启动）。 */
let doneThisProcess = false

/** 只给用例用：把「本轮已清」的标记复位。 */
export function resetStartupGateForTest(): void {
  doneThisProcess = false
}

export async function runDsBotStartupOnce(deps: DsBotStartupOnceDeps): Promise<void> {
  if (doneThisProcess) {
    deps.log('session-reset-skipped', { reason: 'already-done-this-process' })
    return
  }
  doneThisProcess = true
  try {
    const rosterInput = buildRosterRunInput({
      dshHome: deps.dshHome,
      root: deps.root,
      url: deps.url,
      sharedWriting: deps.sharedWriting,
      fetchImpl: deps.fetchImpl,
      sessionExists: deps.sessionExists,
      ...(deps.chiefAvatar === undefined ? {} : { chiefAvatar: deps.chiefAvatar })
    })
    const poster = await createDshBotPost({ url: rosterInput.url, fetchImpl: rosterInput.fetchImpl })
    if (!poster.ok) {
      // 握手不过：不清、不删，交给 roster 自己按老路径再试一次（它有自己的失败分类与日志）。
      deps.warn('session-reset-failed', { kind: 'handshake', detail: poster.detail })
      const fallback = await ensureDsBotRoster({ ...rosterInput, log: deps.log })
      if (fallback.failure !== undefined) {
        deps.warn('roster-failed', { kind: fallback.failure.kind, detail: fallback.failure.detail })
      }
      return
    }
    let rosterMap: Readonly<Record<string, string>> = rosterInput.rosterMap ?? {}
    const writeMap = (map: Readonly<Record<string, string>>): void => {
      rosterMap = map
      rosterInput.onRosterMap?.(map)
    }
    // 0) 退役：用户明确说没用的角色，不再注册；已经存在的 bot 顺手删掉（含它的会话）。
    await retireRemovedRoleBots({
      bots: rosterInput.existingBots ?? [],
      rosterMap,
      post: poster.post,
      onRosterMap: writeMap,
      ...(deps.sessionBytes === undefined ? {} : { sessionBytes: deps.sessionBytes }),
      log: deps.log
    })
    // 1) 清：产品智能体的会话换成新的（谁的名单、清谁，见 bypassEmbedDsBotSessionReset 的文件头）。
    const reset = await resetProductBotSessions({
      plans: rosterInput.plans,
      bots: rosterInput.existingBots ?? [],
      rosterMap,
      post: poster.post,
      sessionExists: rosterInput.sessionExists,
      onRosterMap: writeMap,
      log: deps.log
    })
    if (reset.failure !== undefined) {
      deps.warn('session-reset-aborted', { kind: reset.failure.kind, detail: reset.failure.detail })
    }
    // 2) 建：清完的与首次安装的都交给 roster 按「缺就建」补齐（含头像、人设同步）。
    const roster = await ensureDsBotRoster({ ...rosterInput, log: deps.log })
    if (roster.failure !== undefined) {
      deps.warn('roster-failed', { kind: roster.failure.kind, detail: roster.failure.detail })
    }
  } catch (error) {
    deps.warn('roster-threw', { message: error instanceof Error ? error.message : String(error) })
  }
}
