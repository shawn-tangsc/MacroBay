/**
 * Owner: scripts。把「分析助手共用写法」渲染成一份构建期产物，供主进程注入旁路的 preset。
 *
 * 为什么要这一步：唯一来源是 `capabilities/briefing/contracts/analysis/analystSharedWriting.ts`
 * （文件头写明「抄一份就会两边悄悄不一致、而且没有用例会红」）。而 `platform/` 不许 import `@products/`，
 * 所以由构建期脚本渲染成 `build/analyst-shared-writing.txt`，主进程只读文件。
 *
 * 用法：`pnpm generate:analyst-writing`（`prebuild` 会顺带跑）。产物在 build/（已 gitignore），不进版本库。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { renderAnalystSharedWritingBlock } from '../capabilities/briefing/contracts/analysis/analystSharedWriting'

const outDir = join(process.cwd(), 'build')
mkdirSync(outDir, { recursive: true })
const target = join(outDir, 'analyst-shared-writing.txt')
const text = renderAnalystSharedWritingBlock()
writeFileSync(target, `${text}\n`, 'utf8')
console.log(`generate-analyst-shared-writing: ${target} (${text.length} 字符)`)
