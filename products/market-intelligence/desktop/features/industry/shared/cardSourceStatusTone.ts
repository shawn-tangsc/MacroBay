import type { CardStatusLightTone } from '@platform/ui/components/card-status-light'

/**
 * 卡头警告灯的四档判据（用户 2026-12-09 定，ui-rules §5）：
 *
 * - 红 `bad`：这张卡依赖的数据源**全部调不通**（有一个通就不算红）；
 * - 黄 `warn`：部分不通 / 部分格未接 / 只读到一部分 / 确实没有数据 / 读到的是旧数据；
 * - 绿 `ok`：所有源都通、且数据是新的；
 * - 灰 `muted`：整卡所有源都没接或没启用（含「还没回来」：一次都还没答上来时不下通/不通的结论）。
 *
 * 判据只在这里写一次：两张戌狗卡（合约驾驶舱、永续持仓与资金费率）各自把四路状态投影成
 * `CardSourceReadiness`，档位由同一个函数算。写进组件就会出现「这张卡改了、那张卡没改」的两份口径。
 *
 * 与「读数失败即红」的旧口径的区别是**看整张卡的源**，不是看某一路这一次读得好不好：
 * 三路坏一路好是黄（卡还能用，但不全），四路全坏才是红（这张卡现在没有可信数）。
 */

/** 一个源在**这一次页面生命周期**里的就绪度。 */
export type CardSourceReadiness =
  /** 读到了、且是这一轮的读数。 */
  | 'reading'
  /** 读到了，但那是旧读数（`staleSince` 这类真实字段），不能当准数用。 */
  | 'stale'
  /** 只读到一部分（一条腿没有、窗口不够）：不是失败，是降级。 */
  | 'partial'
  /** 源通了，但确实没有数据（「没有」不是「拿不到」）。 */
  | 'empty'
  /** 这一次调不通（请求失败/被拒/超时/整块读数缺席）。 */
  | 'failed'
  /** 还没回来；一次都还没答上来之前不能判它通或不通。 */
  | 'loading'
  /** 这个源没配 / 没启用：一次请求都没发。 */
  | 'not-connected'

/** 各读口的四态（`useDashboardRatio` 等）加上「未开」的 `idle`。 */
export type CardSourceReadState = 'idle' | 'loading' | 'available' | 'partial' | 'empty' | 'unavailable'

/** 单个源的读数状态 → 就绪度。`stale` 只在真的读到（available）时才成立。 */
export function cardSourceReadiness(state: CardSourceReadState, stale = false): CardSourceReadiness {
  switch (state) {
    case 'idle': return 'not-connected'
    case 'loading': return 'loading'
    case 'available': return stale ? 'stale' : 'reading'
    case 'partial': return 'partial'
    case 'empty': return 'empty'
    case 'unavailable': return 'failed'
  }
}

/**
 * 四路（或几路）就绪度 → 一档。顺序即优先级，先命中的先赢：
 * 1. 全都调不通 → 红（这张卡的源全体不可达）；
 * 2. 全都未接/还没回来 → 灰（没有可判断的源）；
 * 3. 全都读到且新 → 绿；
 * 4. 其余 → 黄（部分坏、部分未接、降级、确实没有、旧读数都在这一档）。
 *
 * 「全部未接」必须是**每一个**源都未接：四路里有一路在读就不是灰。
 */
export function cardSourceTone(sources: readonly CardSourceReadiness[]): CardStatusLightTone {
  // 没有源可判：既不是「都坏了」也不是「都通了」，退到最弱的一档（与未接同档）。
  if (sources.length === 0) return 'muted'
  if (sources.every((state) => state === 'failed')) return 'bad'
  if (sources.every((state) => state === 'not-connected' || state === 'loading')) return 'muted'
  if (sources.every((state) => state === 'reading')) return 'ok'
  return 'warn'
}
