# Package licences

Every npm package, direct or transitive, has a record here before it lands in
the repository. `package-lock.json` pins the exact versions, so this list can be
checked against it. A package's licence is read from its own `package.json`.

## Approved licences

Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause, ISC, PostgreSQL. Anything else needs a decision first.

## Accepted for development only

These come with `nx`. Their licences are accepted for packages used only in
development, not for anything that runs or is shipped.

| Package | Version | Licence |
|---|---|---|
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 |
| argparse | 2.0.1 | Python-2.0 |
| minimatch | 11.0.8 | BlueOak-1.0.0 |
| tslib | 2.9.1 | 0BSD |

## Direct

| Package | Version | Licence | Reason |
|---|---|---|---|
| @grpc/grpc-js | 1.14.7 | Apache-2.0 | gRPC to the core and the ledger; the framework's gRPC transport uses it. |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 | Loads the platform's proto files at run time; the framework's gRPC transport uses it. |
| @types/node | 24.19.5 | MIT | Types for Node. |
| nx | 24.2.1 | MIT | Runs the workspace's tasks. |
| typescript | 6.0.3 | Apache-2.0 | Type check. Pinned to 6, the newest this version of nx accepts. |

## Transitive

| Package | Version | Licence | Use |
|---|---|---|---|
| @clack/core | 1.4.3 | MIT | development |
| @clack/prompts | 1.7.0 | MIT | development |
| @emnapi/core | 1.11.3 | MIT | development |
| @emnapi/runtime | 1.11.3 | MIT | development |
| @emnapi/wasi-threads | 1.2.3 | MIT | development |
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 | development |
| @jest/diff-sequences | 30.3.0 | MIT | development |
| @js-sdsl/ordered-map | 4.4.2 | MIT | runtime |
| @napi-rs/wasm-runtime | 1.2.7 | MIT | development |
| @nx/nx-darwin-arm64 | 24.2.1 | MIT | development |
| @nx/nx-darwin-x64 | 24.2.1 | MIT | development |
| @nx/nx-freebsd-x64 | 24.2.1 | MIT | development |
| @nx/nx-linux-arm-gnueabihf | 24.2.1 | MIT | development |
| @nx/nx-linux-arm64-gnu | 24.2.1 | MIT | development |
| @nx/nx-linux-arm64-musl | 24.2.1 | MIT | development |
| @nx/nx-linux-x64-gnu | 24.2.1 | MIT | development |
| @nx/nx-linux-x64-musl | 24.2.1 | MIT | development |
| @nx/nx-win32-arm64-msvc | 24.2.1 | MIT | development |
| @nx/nx-win32-x64-msvc | 24.2.1 | MIT | development |
| @protobufjs/aspromise | 1.1.2 | BSD-3-Clause | runtime |
| @protobufjs/base64 | 1.1.2 | BSD-3-Clause | runtime |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause | runtime |
| @protobufjs/eventemitter | 1.1.1 | BSD-3-Clause | runtime |
| @protobufjs/fetch | 1.1.1 | BSD-3-Clause | runtime |
| @protobufjs/float | 1.0.2 | BSD-3-Clause | runtime |
| @protobufjs/path | 1.1.2 | BSD-3-Clause | runtime |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause | runtime |
| @protobufjs/utf8 | 1.1.2 | BSD-3-Clause | runtime |
| @tybys/wasm-util | 0.10.3 | MIT | development |
| @yarnpkg/lockfile | 1.1.0 | BSD-2-Clause | development |
| @zkochan/js-yaml | 0.0.7 | MIT | development |
| ansi-regex | 5.0.1 | MIT | runtime |
| ansi-styles | 4.3.0 | MIT | runtime |
| argparse | 2.0.1 | Python-2.0 | development |
| balanced-match | 4.0.3 | MIT | development |
| base64-js | 1.5.1 | MIT | development |
| bl | 4.1.0 | MIT | development |
| brace-expansion | 5.0.13 | MIT | development |
| buffer | 5.7.1 | MIT | development |
| cli-spinners | 2.6.1 | MIT | development |
| cliui | 8.0.1 | ISC | runtime |
| color-convert | 2.0.1 | MIT | runtime |
| color-name | 1.1.4 | MIT | runtime |
| dotenv | 16.4.7 | BSD-2-Clause | development |
| dotenv-expand | 12.0.3 | BSD-2-Clause | development |
| ejs | 5.0.1 | Apache-2.0 | development |
| emoji-regex | 8.0.0 | MIT | runtime |
| end-of-stream | 1.4.5 | MIT | development |
| escalade | 3.2.0 | MIT | runtime |
| escape-string-regexp | 1.0.5 | MIT | development |
| fast-string-truncated-width | 3.0.3 | MIT | development |
| fast-string-width | 3.0.2 | MIT | development |
| fast-wrap-ansi | 0.2.0 | MIT | development |
| figures | 3.2.0 | MIT | development |
| fs-constants | 1.0.0 | MIT | development |
| get-caller-file | 2.0.5 | ISC | runtime |
| ieee754 | 1.2.1 | BSD-3-Clause | development |
| ignore | 7.0.12 | MIT | development |
| inherits | 2.0.4 | ISC | development |
| is-fullwidth-code-point | 3.0.0 | MIT | runtime |
| isexe | 2.0.0 | ISC | development |
| json5 | 2.2.3 | MIT | development |
| jsonc-parser | 3.3.1 | MIT | development |
| lines-and-columns | 2.0.3 | MIT | development |
| lodash.camelcase | 4.3.0 | MIT | runtime |
| long | 5.3.2 | Apache-2.0 | runtime |
| minimatch | 11.0.8 | BlueOak-1.0.0 | development |
| minimist | 1.2.8 | MIT | development |
| npm-run-path | 4.0.1 | MIT | development |
| once | 1.4.0 | ISC | development |
| path-key | 3.1.1 | MIT | development |
| picocolors | 1.1.1 | ISC | development |
| protobufjs | 7.6.6 | BSD-3-Clause | runtime |
| readable-stream | 3.6.2 | MIT | development |
| require-directory | 2.1.1 | MIT | runtime |
| resolve.exports | 2.0.3 | MIT | development |
| safe-buffer | 5.2.1 | MIT | development |
| semver | 7.8.6 | ISC | development |
| sisteransi | 1.0.5 | MIT | development |
| smol-toml | 1.9.0 | BSD-3-Clause | development |
| string-width | 4.2.3 | MIT | runtime |
| string_decoder | 1.3.0 | MIT | development |
| strip-ansi | 6.0.1 | MIT | runtime |
| strip-bom | 3.0.0 | MIT | development |
| tar-stream | 2.2.0 | MIT | development |
| tmp | 0.2.7 | MIT | development |
| tsconfig-paths | 4.2.0 | MIT | development |
| tslib | 2.9.1 | 0BSD | development |
| undici | 7.30.1 | MIT | development |
| undici-types | 7.24.6 | MIT | runtime |
| util-deprecate | 1.0.2 | MIT | development |
| which | 3.0.1 | ISC | development |
| wrap-ansi | 7.0.0 | MIT | runtime |
| wrappy | 1.0.2 | ISC | development |
| y18n | 5.0.8 | ISC | runtime |
| yaml | 2.9.0 | ISC | development |
| yargs | 17.7.2 | MIT | development |
| yargs | 17.7.3 | MIT | runtime |
| yargs-parser | 21.1.1 | ISC | runtime |
