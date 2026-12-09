[English](./card-status-light.md) | [中文](./card-status-light.zh-CN.md) | [← 文档](../README.md)

# 卡片状态灯

卡片标题行里那颗 8px 的灯渲染 `@platform/ui/components/card-status-light` 的 `CardStatusLight`。
各卡不要自己画。

它**不是** `StatusPill`：药丸是「一行状态字 + 辅助圆点」，灯是卡头里的一颗小灯，没有字、不占一行。

## API

| 属性 | 类型 | 为什么 |
| --- | --- | --- |
| `tone` | `'ok' \| 'warn' \| 'bad' \| 'muted'` | 这张卡**现在**的状态：正常 / 旧数据或降级 / 读失败 / 未启用。第五个值编译不过。 |
| `ariaLabelKey` | `string`，可选 | 状态词的**覆盖**键。不传就由组件按平台表自己命名。 |
| `resolveText` | `(key: string) => string`，可选 | 覆盖键的解析入口。不传就用平台的解析。 |
| `className` | `string`，可选 | **合并**到根节点（组件自己的两个类保留）。只用于调用点给间距。 |

根节点带 `data-card-status-light="<tone>"`（另保留 `data-tone`）。调用点用它当挂点：
`.卡名行 [data-card-status-light] { margin-left: 6px }`。**位置与间距归调用点——组件不自带 margin。**

**文案由组件自己解析**：状态词（`ui.cardStatus.<tone>`）与悬停/聚焦那一行说明（`ui.cardStatus.hint.*`）
都来自组件自己的表，中英各一份，语言读壳层——所以调用点一行就够：`<CardStatusLight tone={tone} />`。
把这件事推给调用方，等于让每个产品为同样四个状态再写四个同义词。

## 组件不做什么

- **不负责排布**：它只给一个 `inline-flex; flex: none` 的盒子；放在卡头哪个位置由调用点决定。
- **不持有状态**：`tone` 由调用方按卡的真实状态算，组件不读数据、也不记住上一次。

## 怎么画出来

一颗**发光的珠子**，不是一块实心色（用户 2026-12-09：「灯还是不够亮，能不能再亮一点」）：

- **灯芯**：径向渐变。中心是热点 `color-mix(in oklab, <tone> 45%, white)`，到边缘回到档位色。
  `white` 只在这里出现一次——它是物理上限，不是调色板里的一个颜色，深浅两个主题的中心都朝它走。
- **边缘色**：档位 token 往当前主题的最强墨色混一档——深色混 35%（提亮），浅色混 15%
  （白底上再往白就是褪色）。色值仍然只有 `--success` / `--caution` / `--danger` / `--muted`。
- **光晕**：三层 `box-shadow`（10 / 18+2 / 23+3px，80% / 45% / 34%），颜色由边缘色推导。四档都带；
  红档最亮、绿/琥珀同档、灰档最弱。后两层带 spread：8px 的点配大模糊半径，阴影能量会被摊到
  几十倍面积上——30px 纯模糊实测外沿只剩 1–2 灰阶，Δ≥8 的可见直径还停在 20px。
- **红档波纹**：只有 `tone="bad"` 才渲染那颗同心圆节点，从灯芯边缘扩到约 26px、opacity .8 → 0，
  1.8s 一轮、无限循环。`prefers-reduced-motion: reduce` 下不播，静态光晕保留。

实测（1x，真 token + 本组件样式，无头浏览器渲 140×140）：

| | 灯芯中心最大通道 | 边缘色 / 卡面对比度 | 光晕直径（Δ≥8 灰阶） |
| --- | --- | --- | --- |
| 深色 | 207–245 / 255 | 6.54–9.20 : 1 | 30–34px（灰档 18px） |
| 浅色 | 166–220 / 255 | 4.72–5.58 : 1 | 34–38px（灰档 22px） |

对比度门槛 4.5:1，由 `cardStatusLightVisual.test.ts` 按真 token 算，改档位色或混色比例会红。

## 类名归属

`card-status-light*` 属于这个组件，只在 `cardStatusLight.css` 声明。

## 尺寸

直径 8px，外圈 1px 半透明描边用 `box-shadow` 画（用 border 会在 `border-box` 下把 8px 吃到 6px），
总占地 10px。光晕与波纹都画在盒子外面，**不占布局**。
