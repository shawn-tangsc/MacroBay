/**
 * Owner: platform/desktop/main/composition。
 *
 * 「启动即拉起旁路宿主」这道门：**等首帧（有界）之后再起**，不是不起。
 *
 * 为什么（2026-12-13 启动量测，同一台账 12:28:29.466→44.931）：子进程起 → `status=ready`
 * **15.47 秒**（MCP 握手 `initialize`、`tools/list` 都在里面），整段压在
 * `window-created→renderer-loaded`(29.56 秒) 中间；而首帧之前没有任何东西需要它
 * （频道应答、日报、自检都是「有人要才要」）。
 *
 * **上界为什么是 4 秒，不是 60 秒（2026-12-14 真机，我上一版写 60 秒，那是错的）**：
 * 首帧相对 `window-created` 实测 18.2 / 28.3 / 17.2 / 19.9 / 18.9 秒，07:33 那次 **76.06 秒**。
 * 也就是说「等首帧」在慢启动里必然退化成「等满上界」：
 * - 60 秒那版在 07:33 记了 `start-deferred {outcome:"timeout", waitedMs:60002}`，
 *   然后 34:25.280 才 start、34:38.210 ready——DSH 那 12.9 秒全落在窗口最后 14 秒里，
 *   恰好是这道门本来要避开的位置（反被它制造出来）；
 * - 改成等 `renderer-loaded` 也不行：那次 `renderer-loaded` 自己就是 76.06 秒才到，
 *   比 60 秒更久，等于把干等拉长。
 *
 * 所以取「短上界 + 超时即起 + 具名原因」：DSH 的启动活摊在窗口加载期间，而不是堆在它收尾那一刻。
 * 这不是「首帧后启动」的完全体——12-15 秒的活没法塞进 14-34 秒的窗口之后而不迟到，
 * 真正的解法是把 DSH 启动做便宜或挪出关键路径（另一件事，不在本门里）。
 *
 * 反向判据：把这里换成直接 `start()`，用例里首帧前就会出现一次 startHost（见同名用例）。
 */
import { waitForRendererFirstFrame } from '../../window/rendererFirstFrame'

/**
 * 等首帧的上界。**4 秒**：短到「慢启动时不会干等」，长到「快机器上首帧信号来得及」。
 * 不改回 60 秒——07:33 的证据在文件头注里。
 */
export const STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS = 4_000

/** 真等到首帧之后才错峰的这 2 秒：那一瞬主进程还在挂载、订阅 IPC、广播一轮。 */
export const STARTUP_HOST_STAGGER_MS = 2_000

export type StartupHostStartInput = Readonly<{
  /** 真正拉起宿主（幂等）。 */
  start: () => void
  /** 退出期判据：窗口已经没了就不在退出链路上新起子进程。 */
  getMainWindow: () => unknown | null
  log: (event: string, fields?: Record<string, unknown>) => void
  /** 用例注入；不传就是等真实首帧。 */
  waitForFirstFrame?: () => Promise<'reached' | 'timeout'>
  /** 用例注入假时钟；不传用 `setTimeout`。 */
  schedule?: (delayMs: number, run: () => void) => void
}>

/**
 * 起宿主前先写名册（2026-12-14 真机：子进程先起、读到旧名册，新名被判「不在宿主里」）。
 *
 * 顺序就是判据：**先写盘、再拉子进程**。写盘返回「文件变了且它正在跑」时，同步里已经重启过
 * （`syncPresetsWithRestart`），这里只负责不让子进程抢在写盘之前起。
 * 反向判据：把两行换个顺序，同名用例里 `order` 会变成 `start-before-sync`。
 */
export function startHostAfterPresetSync(input: Readonly<{
  /** 先做的事（同步）：按角色表对齐 bot 名册。异步也要等它完成——子进程读的正是这份名册。 */
  syncNames?: () => Promise<void> | void
  syncPresets: () => unknown
  start: () => void
  log?: (event: string, fields?: Record<string, unknown>) => void
}>): void {
  // 顺序：名册（异步，等它）→ 预置写盘（同步）→ 起子进程。任何一步抛错都不许起子进程。
  void (async () => {
    try {
      await input.syncNames?.()
      input.syncPresets()
      input.log?.('start-host-after-preset-sync', { order: 'preset-then-start' })
      input.start()
    } catch (error) {
      input.log?.('start-host-after-preset-sync-failed', { message: error instanceof Error ? error.message : String(error) })
    }
  })()
}

/**
 * 排一次「首帧后起宿主」。**同步返回**，绝不 await——启动链不许被它拖住。
 *
 * 与 `deferUntilAfterFirstFrame`（启动迁移那道门）的区别只有一条：**总时长有界**。
 * 那道门是「晚一点跑，一秒不少」，超时之后照样再等 2 秒；这道门是「等不到就别等」，
 * 超时立刻起，不再叠那 2 秒——否则上界变成 4+2=6 秒，又回到「等满上界」的老毛病。
 */
export function startBypassEmbedHostAfterFirstFrame(input: StartupHostStartInput): void {
  const schedule = input.schedule ?? ((delayMs: number, run: () => void) => {
    const timer = setTimeout(run, delayMs)
    timer.unref?.()
  })
  const startedAt = Date.now()
  void (async () => {
    let outcome: 'reached' | 'timeout' = 'timeout'
    try {
      const wait = input.waitForFirstFrame ?? (() => waitForRendererFirstFrame({ timeoutMs: STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS }))
      outcome = await wait()
    } catch {
      // 等待本身抛错按超时处理：照起，绝不把「等不到」变成「不起」。
      outcome = 'timeout'
    }
    // 具名原因：日志里要能一眼分出「等到首帧才起」和「等满了、直接起」。
    input.log('start-deferred', {
      outcome,
      waitedMs: Date.now() - startedAt,
      reason: outcome === 'reached' ? 'first-frame' : 'first-frame-timeout'
    })
    if (outcome === 'reached') {
      await new Promise<void>((resolve) => { schedule(STARTUP_HOST_STAGGER_MS, resolve) })
    }
    try {
      if (input.getMainWindow() === null) {
        input.log('start-deferred-skipped', { reason: 'no-window' })
        return
      }
      input.start()
    } catch (error) {
      input.log('start-deferred-failed', { message: error instanceof Error ? error.message : String(error) })
    }
  })()
}
