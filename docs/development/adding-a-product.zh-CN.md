[English](./adding-a-product.md) | [中文](./adding-a-product.zh-CN.md)

# 新增产品

产品是通过 manifest 注册的可拆卸壳。平台不需要知道它的领域，领域行为归 `capabilities/` 里的能力包，
不归产品。

## 1. 建壳

```text
products/<product-id>/
  product.manifest.ts
  contracts/
  catalogs/
  desktop/
    pages/
```

最小产品可以只有 manifest、契约/目录和页面。不要在产品的目录下建 `service/`、`application/`、
`jobs/`、采集器或 `agents/`——那是能力层的职责。

## 2. 声明 manifest

manifest 说明壳要加载什么：

- 产品 id 与显示名；
- 启用的 `capabilities`（来自 `capabilities/*/capability.manifest.ts` 的能力 id）；
- 壳贡献：菜单页、首页动作、渲染层启动模块、窗口入口；
- `serviceRoutes`：由能力注册的 IPC 方法名；
- 默认产品级智能体身份；
- 可选 `notificationNamespace`：改名产品保留已签署通知 id 的兼容命名空间。

保持贡献 id 稳定。改页面名或路由会改变深链与已保存偏好。

## 3. 启用能力

领域工作（源项、采集、存储、分析、卡片/详情、设置界面、作业）放 `capabilities/<name>`。在 manifest 的
`capabilities` 数组里启用能力 id 即可。平台生成的 `capabilityAssembly` 会配置启用能力并注册它们的
作业、IPC、工具与通知，产品不写 service bootstrap。

页面组件与能力 UI 经公开入口（`@capabilities/<name>/ui`）获取；运行时读数据经
`capabilities/<name>` / `readPorts`。跨能力只能走公开入口。

## 4. 加页面

产品页面放产品的 `desktop` 目录。页面使用平台 UI 规范、主题 token 与本产品自己的 i18n 文案。shell 通过
生成注册表加载页面，不直接 import。

## 5. 生成并运行

```bash
pnpm generate:products
pnpm generate:capabilities
pnpm dev
```

确认菜单项、页面与贡献只在产品存在、且启用的能力已安装时出现。

## 6. 测试可删除性

1. 删除 `products/<product-id>`。
2. 执行 `pnpm generate:products`。
3. 启动应用。

shell 必须仍然能启动。若失败，说明平台或壳还在 import 产品，或产品声明了不存在的能力。

## 7. 补测试

至少包括：

- manifest 与生成注册表投影；
- 契约/路由形状；
- 主路由的页面渲染；
- 如果产品贡献了关键接口，再加一条删除/边界守卫。

## 下一步

- [平台与产品](../platform/platform-and-products.zh-CN.md)
- [测试](./testing.zh-CN.md)
- [架构](../platform/architecture.zh-CN.md)
