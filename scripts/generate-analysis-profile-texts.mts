/**
 * 生成 `contracts/analysisProfileTexts.ts`：把 10 份 profile 的正文烧成编译期常量。
 *
 * 为什么不用运行时读文件（Chief 2026-11-28 定）：缺档是 fail-closed 抛错，打包产物里没有那份
 * `.md` 时，后果不是「少一段导读」，而是**每一次分析都直接失败**。常量随代码进包，运行时零 IO。
 *
 * `.md` 仍是唯一正文来源：改了它不重新生成，`analysisProfileTexts.test.ts` 当场红。
 *
 * 用法：pnpm tsx scripts/generate-analysis-profile-texts.mts
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const root = process.cwd()
const profileDirs = [
  'capabilities/market-watch/analysis/profiles',
  'capabilities/macro-research/analysis/profiles',
  'capabilities/sentiment/analysis/profiles',
  'capabilities/funds-ledger/analysis/profiles',
  'capabilities/derivatives/analysis/profiles',
  'capabilities/intelligence/analysis/profiles',
  'capabilities/event-watch/analysis/profiles',
  'capabilities/market-open/analysis/profiles',
  'platform/ai/analysis-run/profiles'
].map(dir => join(root, dir))
const target = join(root, 'capabilities/briefing/contracts/analysis/analysisProfileTexts.ts')

const files = profileDirs.flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith('.md'))).sort()
const filePathOf = (name: string): string => {
  for (const dir of profileDirs) {
    const candidate = join(dir, name)
    try { readFileSync(candidate); return candidate } catch { /* next */ }
  }
  throw new Error(`profile markdown not found: ${name}`)
}

if (files.length === 0) {
  console.error('no profile markdown found; refusing to write an empty table')
  process.exit(1)
}

const entries = files.map((name) => {
  const text = readFileSync(filePathOf(name), 'utf8')
  return `  ${JSON.stringify(name)}: ${JSON.stringify(text)}`
})

const body = `/**
 * 导读 profile 的正文，**由 scripts/generate-analysis-profile-texts.mts 生成，不要手改**。
 *
 * 正文的唯一来源是各能力 analysis/profiles/*.md（10-manual-rerun 在 platform/ai/analysis-run/profiles）；
 * 这个文件只是把它烧成编译期常量，好让主进程零 IO 取到（缺档是 fail-closed，运行时读文件会把
 * 「包内没带」变成「每次分析都失败」）。
 *
 * 改了 .md 没重新生成 → analysisProfileTexts.test.ts 红。
 */
export const analysisProfileTexts = Object.freeze({
${entries.join(',\n')}
} as const)

export type AnalysisProfileFile = keyof typeof analysisProfileTexts
`

writeFileSync(target, body, 'utf8')
console.log(`generated ${relative(root, target)} from ${files.length} profile files`)
