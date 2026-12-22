[English](./adding-a-product.md) | [中文](./adding-a-product.zh-CN.md)

# Adding a product

A product is a removable shell registered through a manifest. The platform must not need to know
its domain, and domain behavior belongs to capabilities under `capabilities/`, not to the product.

## 1. Create the shell

```text
products/<product-id>/
  product.manifest.ts
  contracts/
  catalogs/
  desktop/
    pages/
```

A minimal product can start with only a manifest, its contracts/catalogs, and a page. Do not create
`service/`, `application/`, `jobs/`, collectors, or `agents/` under the product; those are
capability-layer responsibilities.

## 2. Declare the manifest

The manifest describes what the shell loads:

- product id and display name;
- enabled `capabilities` (capability ids from `capabilities/*/capability.manifest.ts`);
- shell contributions: menu pages, home header actions, renderer boot modules, window entries;
- `serviceRoutes` for IPC methods registered by capabilities;
- the default product-level agent identity;
- optional `notificationNamespace` when a renamed product must keep signed notification ids stable.

Keep contribution ids stable. Renaming a page or changing a route changes deep links and persisted
preferences.

## 3. Enable capabilities

Domain work (sources, collection, storage, analysis, cards/details, settings panels, jobs) belongs
in `capabilities/<name>`. Enable the capability ids in the manifest's `capabilities` array. The
platform's generated capability assembly configures enabled capabilities and registers their jobs,
IPC, tools, and notifications; the product does not write a service bootstrap.

Page components and capability UI come through public entries (`@capabilities/<name>/ui`), and
runtime reads come through `capabilities/<name>` / `readPorts`. Cross-capability access must go
through public entries only.

## 4. Add a page

Product pages live under the product's `desktop` folder. They should use platform UI conventions,
theme tokens, and i18n text owned by the product. The shell loads the page through the generated
registry, not through a direct import.

## 5. Generate and run

```bash
pnpm generate:products
pnpm generate:capabilities
pnpm dev
```

Check that the menu entry, page, and contributions appear only when the product is present and the
enabled capabilities are installed.

## 6. Test removal

1. Delete `products/<product-id>`.
2. Run `pnpm generate:products`.
3. Start the app.

The shell must still start. If it fails, a platform or shell file still imports the product, or the
product declares a capability that does not exist.

## 7. Add tests

At minimum:

- manifest and generated-registry projection;
- contract/route shapes;
- page-level rendering for the main route;
- a removal/boundary guard if the product contributes a critical seam.

## Next

- [Platform and products](../platform/platform-and-products.md)
- [Testing](./testing.md)
- [Architecture](../platform/architecture.md)
