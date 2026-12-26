/**
 * 首页场景增量更新的纯判据：终端追加/重铺、图结构指纹、流程指纹。
 * 引擎本体只做 DOM 动作，这些比较放在这里可单测。
 */
import type { ResolvedHomeScreen } from './homeScreenText'
import type { SceneTerminalLine } from './homeSceneTerminal'

export type TerminalPatch =
  | Readonly<{ kind: 'same' }>
  | Readonly<{ kind: 'append'; lines: readonly SceneTerminalLine[] }>
  | Readonly<{ kind: 'prepend'; lines: readonly SceneTerminalLine[] }>
  | Readonly<{ kind: 'reset' }>

function sameTerminalLine(left: SceneTerminalLine, right: SceneTerminalLine | undefined): boolean {
  if (right === undefined) return false
  if (left.text !== right.text || left.time !== right.time || left.roleColor !== right.roleColor
    || (left.routine === true) !== (right.routine === true) || (left.wrap === true) !== (right.wrap === true)) return false
  if ((left.parts === undefined) !== (right.parts === undefined)) return false
  if (left.parts === undefined || right.parts === undefined) return true
  return left.parts.length === right.parts.length && left.parts.every((part, index) => {
    const other = right.parts?.[index]
    return other !== undefined && part.kind === other.kind && part.text === other.text
  })
}

/** 旧前缀没变就只补新行；顺序/内容/分段变了才重铺。 */
export function terminalPatchOf(
  previous: readonly SceneTerminalLine[],
  next: readonly SceneTerminalLine[]
): TerminalPatch {
  if (next.length === previous.length && next.every((line, index) => sameTerminalLine(line, previous[index]))) {
    return { kind: 'same' }
  }
  if (next.length >= previous.length && previous.every((line, index) => sameTerminalLine(line, next[index]))) {
    return { kind: 'append', lines: next.slice(previous.length) }
  }
  if (next.length > previous.length && previous.length > 0
    && previous.every((line, index) => sameTerminalLine(line, next[index + next.length - previous.length]))) {
    return { kind: 'prepend', lines: next.slice(0, next.length - previous.length) }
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
