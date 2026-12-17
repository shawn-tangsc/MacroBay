/**
 * 首页场景增量更新的纯判据：终端追加/重铺、图结构指纹、流程指纹。
 * 引擎本体只做 DOM 动作，这些比较放在这里可单测。
 */
import type { ResolvedHomeScreen } from './homeScreenText'
import type { SceneTerminalLine } from './homeSceneTerminal'

export type TerminalPatch =
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'append'; lines: readonly SceneTerminalLine[] }>
  | Readonly<{ kind: 'reset' }>

/** 旧前缀没变就只补新行；顺序/内容变了才重铺。 */
export function terminalPatchOf(
  previous: readonly SceneTerminalLine[],
  next: readonly SceneTerminalLine[]
): TerminalPatch {
  if (next.length === previous.length && next.every((line, index) => line.tone === previous[index]?.tone && line.text === previous[index]?.text)) {
    return { kind: 'same' }
  }
  if (next.length >= previous.length && previous.every((line, index) => next[index]?.tone === line.tone && next[index]?.text === line.text)) {
    return { kind: 'append', lines: next.slice(previous.length) }
  }
  return { kind: 'reset' }
}

export function sceneGraphSignatureOf(next: ResolvedHomeScreen, nodes: readonly Readonly<{ id: string; online: boolean }>[]): string {
  return JSON.stringify([next.externalLinks ?? [], nodes.map((node) => [node.id, node.online])])
}

export function sceneFlowSignatureOf(next: ResolvedHomeScreen): string {
  return JSON.stringify(
    next.flows.map((flow) => [flow.kind, flow.from ?? '', flow.to ?? '', flow.label, flow.title, flow.tone ?? '', flow.toStatus ?? ''])
  )
}
