/**
 * 正文与「变更摘要」共用的一套数字读法：两边必须用同一套，否则会出现
 * 「应用先把它印给模型看、再因为模型引用它而拒收」。
 */
export function percentagesIn(text: string): number[] {
  return [...text.matchAll(/(?<![\d%％–—])([-−])?(\d+(?:\.\d+)?)\s*(?:%|％)/gu)]
    .map(match => Number(`${match[1] === undefined ? '' : '-'}${match[2]}`))
    .filter(value => Number.isFinite(value))
}

/** 字符串里的普通数字（不要求带百分号），同样带符号。 */
export function numbersIn(text: string): number[] {
  return [...text.matchAll(/(?<![\d.])([-−])?(\d+(?:\.\d+)?)/gu)]
    .map(match => Number(`${match[1] === undefined ? '' : '-'}${match[2]}`))
    .filter(value => Number.isFinite(value))
}
