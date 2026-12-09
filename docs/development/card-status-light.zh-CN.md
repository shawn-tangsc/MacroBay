[English](./card-status-light.md) | [中文](./card-status-light.zh-CN.md) | [← 文档](../README.md)

# 卡片状态灯

卡片标题行末尾那颗 8px 的灯渲染 `@platform/ui/components/card-status-light` 的 `CardStatusLight`。
各卡不要自己画。

它**不是** `StatusPill`：药丸是「一行状态字 + 辅助圆点」，灯是卡头里的一颗小灯，没有字、不占一行。

## API

| 属性 | 类型 | 为什么 |
| --- | --- | --- |
| `tone` | `'ok' \| 'warn' \| 'bad' \| 'muted'` | 这张卡**现在**的状态：正常 / 旧数据或降级 / 读失败 / 未接未启用。第五个值编译不过。 |
| `ariaLabelKey` | `string`，必填 | 状态词的键。它是这颗灯的读屏名——颜色是第二信号，永远不是唯一信号。 |
| `resolveText` | `(key: string) => string` | 调用方的文案解析入口，与 `StatusPill`、`IconButton` 一致。 |

悬停与聚焦时那一行说明来自组件自己的表（`ui.cardStatus.hint.*`，中英各一份）——调用方的键只负责状态词。

## 组件不做什么

- **不负责排布**：它只给一个 `inline-flex; flex: none` 的盒子；调用点把它放在卡名行最后
  （卡名 → ⓘ 4px → 灯 6px）。
- **不持有状态**：`tone` 由调用方按卡的真实状态算，组件不读数据、也不记住上一次。

## 类名归属

`card-status-light*` 属于这个组件，只在 `cardStatusLight.css` 声明。

## 尺寸

直径 8px，外圈 1px 半透明描边用 `box-shadow` 画（用 border 会在 `border-box` 下把 8px 吃到 6px），
总占地 10px。
