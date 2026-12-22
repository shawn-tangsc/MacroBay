[English](./platform-and-products.md) | [中文](./platform-and-products.zh-CN.md)

# 平台与产品

MacroBay 的拆分目标是：即使删掉内置的 `crypto` 产品壳，桌面 shell、能力层与 AI 平台仍然可用。

## 规则

```text
platform 不得 import 能力或产品实现
能力层不得 import 产品
products 可以 import 能力与 platform
apps/desktop-shell 通过生成注册表加载产品与能力
```

这是依赖规则，不是目录习惯。平台一旦开始 import 产品实现，产品就不再可拆卸。方向永远是
`products/* → capabilities/* → platform/*`。

## 产品贡献什么

产品只是壳，通过 `products/<product-id>/product.manifest.ts` 声明：

- 产品 id、显示名、版本、描述；
- `capabilities`：启用了哪些能力包；
- 壳贡献：菜单页、首页动作、渲染层启动模块、窗口入口；
- `serviceRoutes`：由能力经平台注册表注册的 IPC 方法名；
- 默认的产品级智能体身份；
- 可选 `notificationNamespace`：改名产品保留已签署通知 id 的兼容命名空间。

内置产品是 `products/crypto`（`id: crypto`，显示名 数字货币 / Crypto）。目录只含
`product.manifest.ts`、`contracts/`、`catalogs/`、`desktop/` 与 README；领域行为在
`capabilities/<name>`。

## 能力贡献什么

`capabilities/<name>` 持有领域行为：源项、采集、存储、分析钩子、卡片/详情、设置界面、智能体、技能、
作业、通知与读口。每个能力包有 `capability.manifest.ts`；公共件（`data-sources`、`settings-hub`、
`shared-contracts`、`shared-skills`）不占十二格，其中 `data-sources` 有 `kind: 'common'` manifest。

能力不感知产品：不写死产品 id、产品名、产品路由，不拿 `productId` 做业务判断。跨能力只走公开入口
（`index.ts` / `ui/index.ts` / `browser.ts`），跨能力取数走 `readPorts`。

## 生成注册表

shell 和平台读取生成注册表：

```bash
pnpm generate:products
pnpm generate:capabilities
```

生成器写出 `products/generated/*` 与 `capabilities/generated/*`。这些是构建产物，被忽略并由标准脚本
重新生成，包括 manifest、shell 注册表、服务路由、能力装配、读口、作业、工具、角色、设置装载表、
分析钩子与源注册表。平台代码只消费这些生成表和注入端口，不 import 能力或产品实现。

## 删除产品

1. 删除 `products/<product-id>`。
2. 执行 `pnpm generate:products`。
3. 重启应用。

shell 仍应能启动。属于该产品的页面、菜单、服务路由和启用的能力会一起消失。如果 `platform` 或
`apps/desktop-shell` 里还有硬编码 import，说明边界已经破了。

## 新增产品

一个最小产品就是一个壳：

- `product.manifest.ts`：id、显示名、版本、服务路由、启用能力、壳贡献、默认智能体；
- `contracts/`：IPC/路由形状与默认智能体身份；
- `catalogs/`：产品级声明数据；
- `desktop/`：页面组合、产品主题文案、薄传输客户端；
- 针对契约与投影的测试。

产品需要领域行为时，去 `capabilities/<name>` 新增或启用能力，而不是在产品里建 `service/`、
`application/`、`jobs/` 或采集器。

## 共享代码

通用基础设施放 `platform`；领域中立共享件放 `capabilities/shared-contracts` 或
`capabilities/shared-skills`；可复用的领域行为放能力包。不要为了避免循环依赖而把产品词汇搬进平台。

## 通知命名空间与作业归属

- 通知事件 id、审批表、producer claims 与文案键是已签署数据。产品在 manifest 用
  `notificationNamespace` 保留旧前缀，平台把命名空间映射到当前产品 id；旧审批与旧通知不迁移、
  不重签。
- 能力作业在 `capability.manifest.ts` 的 `jobs` 声明，由平台按能力的 `capabilityId` 注册；
  `job_runs.capability_id` 记录归属，`job_runs.product_id` 只是历史兼容列，不再作为归属。

## 生成文件

不要手改 `products/generated/*` 或 `capabilities/generated/*`。它们是构建产物；注册表看起来过期时，
重新运行生成器并重启开发服务器。

## 下一步

- [架构](./architecture.zh-CN.md)
- [开发环境](../development/setup.zh-CN.md)
- [新增产品](../development/adding-a-product.zh-CN.md)
