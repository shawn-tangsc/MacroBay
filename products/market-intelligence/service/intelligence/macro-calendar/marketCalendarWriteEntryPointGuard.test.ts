import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * **单一写入口棘轮**（契约 §9 第 1 条）。
 *
 * 标准表的写入必须只有一条路：`mi_calendar_events` 的 SQL 只许出现在标准表那个文件里，
 * 生产代码里调用写入端的点**只许是下面这张清单里的那些**。
 *
 * 这是**棘轮**：今天通过，将来任何人多加一个写入入口就红。红不是让你把断言数字改大，
 * 而是让你回答「为什么这件事需要第二条写入口」；答不上来就并回那一条路。
 * 今晚已经删掉过一条后门（`dualWriteObservationBatch`，0 调用者、没有零值判据）。
 *
 * **2026-11-25 的第二次调用点（R46 §4）**：`optionsExpirySchedule` 是**规则生成的日程**，
 * 它不是采到的一行、也不经过任何适配器，但它仍然**走同一个写入端**（`upsertCalendarStandardRow`，
 * 由它算档、写身份、守 present 不被 missing 覆盖），没有第二条 INSERT——上面第一条判据仍盯着这件事。
 * 另一条路只能是「另开一条 INSERT」，那会把 identity/importance/`value_state` 三条不变量各抄一份。
 */
const REPO = new URL('../../../../../', import.meta.url).pathname
const SCAN_ROOTS = [join(REPO, 'products/market-intelligence'), join(REPO, 'capabilities/event-watch/macro-calendar')] as const
const STANDARD_TABLE_FILE = 'capabilities/event-watch/macro-calendar/marketCalendarStandardTable.ts'
const WRITER = 'upsertCalendarStandardRow'
/**
 * 允许的调用点（路径 + 为什么）。新增一处必须在这里写清理由，**不是把数字改大**。
 * - `marketCalendarStandardDualWrite`：采集侧把一行观测写成标准行（唯一常规写者）。
 * - `options-expiry/optionsExpirySchedule`：R46 的规则生成日程（每月一条，不依赖采集）。
 * - `marketCalendarHistoricalValueFill`：补值改走**同一个**写入端（`c19e50475`，字段级合并 + 审计、
 *   回刷只按落地那一期）。这一处是**收口**，不是新开旁路：它替掉的是原来自己拼 SQL 的那条路，
 *   所以清单里加的是「收口后的合法调用点」——去掉它才会把旁路请回来。
 */
const ALLOWED_CALLERS: readonly Readonly<{ path: string; why: string }>[] = Object.freeze([
  { path: 'capabilities/event-watch/macro-calendar/marketCalendarStandardDualWrite.ts', why: '采集侧写标准行' },
  { path: 'capabilities/event-watch/macro-calendar/options-expiry/optionsExpirySchedule.ts', why: 'R46 规则生成的期权到期日程' },
  { path: 'products/market-intelligence/service/intelligence/macro-calendar/marketCalendarHistoricalValueFill.ts', why: 'c19e50475 把补值收进唯一写入端（字段级合并 + 审计），是收口后的调用点，不是新旁路' },
  {
    path: 'products/market-intelligence/service/intelligence/macro-calendar/marketCalendarWebBackfill.ts',
    why: '网上回补写回（用户 2026-12-07 / Chief 2026-12-07）：分析师找到值后只走 upsertCalendarStandardRow，'
      + '值落在 web_backfill_json（不碰 values_json）、不改来源两列（preserveProvenance），'
      + '分析师那侧不许自己拼 SQL'
  },
  {
    path: 'products/market-intelligence/service/intelligence/macro-calendar/marketStructureWrite.ts',
    why: '83dd2b177 起规则日程（四巫日/指数重排/半日市）写普通事件行：row_kind=\'release\'、'
      + 'countryCode=GLB、values_json=\'{}\'、value_state=missing，只走 upsertCalendarStandardRow，'
      + '与其余写入方同一入口——不自己拼 SQL、不另开 row_kind 档'
  }
])

function productionFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '__baselines__') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) { productionFiles(full, out); continue }
    if ((entry.endsWith('.ts') || entry.endsWith('.tsx')) && !/\.test\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

describe('标准表只有一个写入口', () => {
  it('写 mi_calendar_events 的 SQL 只出现在标准表那个文件里', () => {
    const offenders = SCAN_ROOTS.flatMap((root) => productionFiles(root))
      .filter((file) => relative(REPO, file) !== STANDARD_TABLE_FILE)
      .filter((file) => /insert\s+(or\s+replace\s+)?into\s+mi_calendar_events\b/i.test(readFileSync(file, 'utf8')))
      .map((file) => relative(REPO, file))
    expect(offenders, `只有 ${STANDARD_TABLE_FILE} 可以直接写标准表；这些文件绕过了它：\n${offenders.join('\n')}`)
      .toEqual([])
  })

  it('生产代码里调用写入端的点只许是清单里的那些（多一处就红）', () => {
    const callSites = SCAN_ROOTS.flatMap((root) => productionFiles(root)).flatMap((file) =>
      readFileSync(file, 'utf8').split('\n')
        .map((line, index) => ({ line, index: index + 1 }))
        .filter(({ line }) => line.includes(`${WRITER}(`) && !line.trimStart().startsWith('export function'))
        .map(({ index }) => ({ path: relative(REPO, file), line: index })))
    const unexpected = callSites.filter(({ path }) => !ALLOWED_CALLERS.some((allowed) => allowed.path === path))
    expect(unexpected, `这些文件不在允许的写入端清单里（要加就写清为什么，并进 ALLOWED_CALLERS）：\n${
      unexpected.map(({ path, line }) => `${path}:${line}`).join('\n')}`).toEqual([])
    expect(callSites).toHaveLength(ALLOWED_CALLERS.length)
  })
})
