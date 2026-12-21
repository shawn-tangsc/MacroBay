/**
 * A3b 的源码守卫：分析运行的留痕只走「转发层/分段句柄 + 公共 API」。
 *
 * 1. 仓库与编排器不再直调旧写点（`runRunning` / `runFinished` / `runSucceeded` / `runReconciled` 已删）；
 * 2. 这几个文件（调用方）不自己调 `recordWork`——留痕归句柄与转发层，调用方只给内容；
 * 3. 分段句柄的唯一调用点是分析编排（见 `platform/agent-hall/ai/agentTaskHandleWhitelist.test.ts`）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../..')

const FILES = [
  '../../platform/ai/analysis-run/store/marketAnalysisRepository.ts',
  '../../platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly.ts',
  'analysis-runtime/analysisRuntime.ts',
  'analysis-runtime/analysisRuntimeDeps.ts',
  'analysis-runtime/analysisLines.ts',
  'analysis-runtime/marketRuntimeLine.ts'
]

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8')
}

describe('分析运行留痕：调用方不写、写点已删', () => {
  it('仓库/编排/收口/运行服务里没有旧写点调用', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      const text = read(file)
      for (const name of ['runRunning', 'runFinished', 'runSucceeded', 'runReconciled']) {
        if (new RegExp(`\\.${name}\\s*\\(`, 'u').test(text)) offenders.push(`${file} :: ${name}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('这些调用方源码 recordWork 0 命中（不自己写殿行）', () => {
    const offenders: string[] = []
    for (const file of FILES) {
      if (/\brecordWork\s*\(/u.test(read(file))) offenders.push(file)
    }
    expect(offenders).toEqual([])
  })

  it('唯一调用 beginAgentTask 的地方是平台运行生命周期，调用方不自己开分段句柄', () => {
    const lifecycle = read('../../platform/ai/analysis-run/run/lifecycle.ts')
    expect(lifecycle).toContain('beginAgentTask(')
    for (const file of FILES) {
      expect(read(file)).not.toContain('beginAgentTask(')
    }
  })
})
