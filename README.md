# constructive-desktop-plugins

Public pnpm workspace for Constructive Desktop plugins. Desktop selects and
bundles plugins at build time, pinning this repository to an exact Git commit.
The first package is [Flows](packages/plugin-flows).

## Development

Use Node.js 22+ and the pnpm version in `package.json`. You can install the
workspace and run its tests without a Desktop checkout:

```sh
pnpm install
pnpm test
```

The Desktop app is private. Full typechecking and running a plugin in Desktop
currently require the Desktop SDK, which is linked locally for maintainers and
provided by Desktop at build time. Publishing the SDK through agentic-kit is
planned so public contributors can develop against it without the Desktop
source.
