[English](./vector-avatar.md) | [中文](./vector-avatar.zh-CN.md) | [← 文档](../README.md)

# 矢量头像

一条形状画成内联 SVG，渲染 `@platform/ui/components/vector-avatar` 的 `VectorAvatar`。
组件只认识**几何**，不认识任何角色：任何 shape 对象都能用。

| 属性 | 类型 | 为什么 |
| --- | --- | --- |
| `shape` | `{ body, shade?, light?, paints?, eyes, dots? }` | 几何。换它换形象，组件一行不改。 |
| `ink` | `string` | **token 名**（`accent`、`text`、`muted`…），渲染成 `color: var(--<ink>)`。不收十六进制色值。 |
| `size` | `22 \| 48 \| 96` | 闭集：卡头徽记 / 折叠头像 / 详情。 |
| `motion` | `'idle' \| 'hover' \| 'fresh' \| 'working'`，缺省 `idle` | 跑哪一档动画。什么时候算这一档由调用方判断，组件不猜。 |
| `ariaLabelKey` | `string`，必填 | 读屏名——头像不是装饰。 |
| `resolveText` | `(key: string) => string` | 调用方的文案解析入口。 |
| `className` | `string`，可选 | 合并到根节点。 |

## 它做什么

- 可见 path 一律 `currentColor`；明暗层同色降透明度（multiply / screen），不新造色档。
- **眼睛用 `mask` 挖空**（白底、黑孔）。是孔，不是黑点：黑点在深色底上会消失，孔会让底色透出来。
- 每个实例一个 `mask` id，同一页两只头像不会把孔合并成一副。

## 换形象、换色是两件事

`shape` 与 `ink` 互不相干：同一只可以换成任何 token 的颜色，任何形状都能用同一套四档动效。
产品的位图上传那条路与这里并行，不冲突。

## 这 12 只的形状还在返修

交付的一套在 48px 及以上认得出来，但 **22px 下彼此难以分辨**——形状数据正在返修。
替换形状不改这个接口：那是产品形状表里的一次数据修改。
