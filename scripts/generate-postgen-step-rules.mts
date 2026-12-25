/**
 * §9.38.1 R1：生成 9 棒规则文件与常驻核心到 `capabilities/we-media/skills/postgen/**`。
 *
 * 唯一内容源仍是既有发帖技能；产物入库但不许手改，守卫重跑比对字节一致。
 * 用法：`pnpm tsx scripts/generate-postgen-step-rules.mts`
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

import { renderPostgenStepRules } from '../capabilities/we-media/workflow/postgenStepRulesSource'

const root = process.cwd()
const output = renderPostgenStepRules(root)
const outputRoot = join(root, 'capabilities/we-media/skills/postgen')

// 产物目录整体重建，避免已删除的分段文件残留；只清理这个固定的生成目录。
rmSync(outputRoot, { recursive: true, force: true })
for (const [path, content] of Object.entries(output)) {
  const absolute = join(root, path)
  mkdirSync(dirname(absolute), { recursive: true })
  writeFileSync(absolute, content, 'utf8')
}
console.log(`generate-postgen-step-rules: ${String(Object.keys(output).length)} files under ${relative(root, outputRoot)}`)
