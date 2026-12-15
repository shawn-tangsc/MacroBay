# data-capabilities

可复用的数据能力层。依赖方向只有一条：

```
products/*  →  data-capabilities/*  →  platform/*
```

往左一步、同层横着一条，都算违规。**不靠自觉**，靠下面这套（2026-12-15 落地，提交 `035a5a77b`）：

- `platform/product-registry/dataLayerBoundary.test.ts`：G1 通用层不 import 本层、G2 本层不 import 产品也不出现产品 id、G3 跨根只能落在 `<name>/index.ts`、G5 不带界面（react / antd / 壳层源码）、G6 不直连网络（出网只走 `platformFetch` / `platformWebSocket`）。**已进预提交**（`scripts/pre-commit.mts` 的 `GUARDS`），扫全树。
- `pnpm check:layer-independence`：G4 可删除性——只含 `platform` + `data-capabilities` + `products/generated` 的临时 tsconfig 跑一次 `tsc --noEmit`。实测约 43 秒，**手动门禁**，不在 `verify` 里。
- `pnpm report:layer-identity`：G7 报告（产品身份符号数 / 近 30 天触碰提交 / 对外类型面），是判「能不能搬」的报告，不是守卫。

本层今天仍是 6 份 README、0 个 `.ts`，所以上面几条在真实树上还是空转——它们的红证是「往真实树塞违规跑红一次」，不是「绿了就算安全」。

## 这里能放什么

- 只服务「数据」的东西：采集、解析、落库、派生计算、健康状态。
- 被至少两个消费者使用，或确定第二个领域（美股 / A 股）要用。
  只有一个页面在用、import 闭包里还有 `products/` 路径的，不搬。

## 这里不许放什么

- 产品身份：产品 id、产品文案键、产品菜单 id、任何 `products/**` 路径。
- 界面：页面、卡片、抽屉、产品 i18n 文案表。
- 领域编排与人设：那是 `products/*` 自己的事。

## 每个能力一个目录，一个公开入口

外部只能 `import '@data-capabilities/<name>'`，也就是该目录的 `index.ts`。
深引内部文件算违规（守卫会报）。

**现在这些目录是空的，只有这份说明。** 目录先建是为了让人看见结构，
不是为了提前定接口——不预先写 `index.ts`、不预先造类型。搬进去的第一笔提交
才创建它的 `index.ts`。
