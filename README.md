# constructive-desktop-plugins

Private pnpm workspace for Constructive Desktop plugins. Desktop selects and
bundles plugins at build time, pinning this repository to an exact Git commit.
The first package is [Flows](packages/plugin-flows).

## Development

Use Node.js 22+ and the pnpm version in `package.json`. Clone
`constructive-desktop` beside this repository, switch it to a branch that
contains `packages/plugin-sdk`, and install its dependencies. The SDK is a
local development link here and a peer dependency in the installed plugin.

```sh
pnpm install
pnpm typecheck
pnpm test
```
