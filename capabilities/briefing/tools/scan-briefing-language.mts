/**
 * 离线扫已有期次的日报语言（只读）：把每一期的文档里**所有字符串叶子**过一遍语言扫描器，
 * 打印命中（期次 + 路径 + 片段），供 B2 决定是否可以把"整版拒发"打开。
 *
 * 为什么要有这个脚本：拒发是个高风险开关。没有在**真实文档**上量过命中集，就不知道会不会把好稿拒掉。
 *
 * 用法（数据库路径只来自显式参数或 `MACROBAY_DATA_DIR`，不默认拼任何产品数据路径）：
 *   pnpm exec tsx capabilities/briefing/tools/scan-briefing-language.mts <dbPath>
 *   pnpm exec tsx capabilities/briefing/tools/scan-briefing-language.mts --data-dir <日报数据目录>
 *   MACROBAY_DATA_DIR=<日报数据目录> pnpm exec tsx capabilities/briefing/tools/scan-briefing-language.mts
 * `--data-dir` / `MACROBAY_DATA_DIR` 指向存放 `daily-briefings.sqlite` 的目录。
 */
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

import { briefingTextBreaches } from '../service/dailyBriefingTextScanner'

const args = process.argv.slice(2)
const positionals: string[] = []
let dataDirArg: string | undefined
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]!
  if (arg === '--data-dir') { dataDirArg = args[index + 1]; index += 1; continue }
  if (arg.startsWith('--data-dir=')) { dataDirArg = arg.slice('--data-dir='.length); continue }
  positionals.push(arg)
}
let dbPath = positionals[0]
if (dbPath === undefined) {
  const dataDir = (dataDirArg ?? process.env.MACROBAY_DATA_DIR ?? '').trim()
  if (dataDir === '') {
    console.error('缺少数据库路径：请传 <dbPath>，或 --data-dir <日报数据目录>，或设置环境变量 MACROBAY_DATA_DIR。')
    console.error('用法：pnpm exec tsx capabilities/briefing/tools/scan-briefing-language.mts <dbPath | --data-dir <目录>>')
    process.exit(1)
  }
  dbPath = join(dataDir, 'daily-briefings.sqlite')
}
const rows = execFileSync('sqlite3', ['-readonly', '-json', dbPath,
  'select edition_date, period_id, locale, document_json from daily_briefings order by edition_date desc, period_id, locale;'],
{ encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

type Row = { edition_date: string; period_id: string; locale: 'zh-CN' | 'en-US'; document_json: string }
const parsed = JSON.parse(rows.trim().length === 0 ? '[]' : rows) as Row[]
const report: unknown[] = []
for (const row of parsed) {
  let document: unknown
  try {
    document = JSON.parse(row.document_json)
  } catch {
    report.push({ date: row.edition_date, period: row.period_id, locale: row.locale, unreadable: true })
    continue
  }
  // 来源数据白名单：逐字来自输入的串（新闻 id、原标题、来源名、URL、事件键/名）。
  // 注意：这是**测量用的近似**——上线时这份清单必须由构建器从输入事实生成，而不是从文档读回来。
  const breaches = briefingTextBreaches({ document, locale: row.locale, sourceTexts: sourceTextsOf(document) })
  report.push({
    date: row.edition_date,
    period: row.period_id,
    locale: row.locale,
    breaches: breaches.map((leaf) => ({ path: leaf.path, text: leaf.text.slice(0, 60) }))
  })
}
console.log(JSON.stringify(report, null, 2))

/** 从文档里取"逐字来自输入"的那几类串，作为测量用的来源白名单。 */
function sourceTextsOf(document: unknown): readonly string[] {
  const found: string[] = []
  const visit = (value: unknown): void => {
    if (typeof value === 'string') return
    if (Array.isArray(value)) { value.forEach(visit); return }
    if (value === null || typeof value !== 'object') return
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (typeof entry === 'string' && /^(?:itemId|sourceId|id|url|eventKey|titleKey|label|sourceLabel|title|countryName)$/u.test(key)) {
        found.push(entry)
        continue
      }
      visit(entry)
    }
  }
  visit(document)
  return found
}
