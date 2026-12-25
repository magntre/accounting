# Package licences

Every npm package, direct or transitive, has a record here before it lands in
the repository. `package-lock.json` pins the exact versions, so this list can be
checked against it. A package's licence is read from its own `package.json`.

## Approved licences

Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause, ISC, PostgreSQL. Anything else needs a decision first.

## Accepted at run time

`tslib` 2.9.1 (0BSD) comes with the application framework and is shipped: its
licence asks nothing of the person who receives it.

## Accepted for development only

These come with `nx`. Their licences are accepted for packages used only in
development, not for anything that runs or is shipped.

| Package | Version | Licence |
|---|---|---|
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 |
| argparse | 2.0.1 | Python-2.0 |
| minimatch | 11.0.8 | BlueOak-1.0.0 |

## Images and tools

Pinned by digest or commit where they are named. An image holds more than the
software listed; it is run or used to build, not redistributed.

| Image or tool | Licence | Use |
|---|---|---|
| `postgres:19.0` | PostgreSQL | The database of an installation and of the tests. |
| `node:24` | MIT | Builds and runs accounting. |
| `golang:1.27.5-trixie` | BSD-3-Clause | Makes the connection test's certificates. |
| OpenSSL, inside those images | Apache-2.0 | Keys, certificates and secrets. |
| Core and ledger, built from source | Apache-2.0 | The platform services of an installation. |

## Direct

| Package | Version | Licence | Reason |
|---|---|---|---|
| @grpc/grpc-js | 1.14.7 | Apache-2.0 | gRPC to the core and the ledger; the framework's gRPC transport uses it. |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 | Loads the platform's proto files at run time; the framework's gRPC transport uses it. |
| @nestjs/common | 12.7.6 | MIT | The application framework. |
| @nestjs/core | 12.7.6 | MIT | The application framework: the context that wires the parts. |
| @nestjs/platform-express | 12.7.6 | MIT | The framework's HTTPS listener for the browser interface. |
| @types/node | 24.19.5 | MIT | Types for Node. |
| @types/pg | 8.23.1 | MIT | Types for the PostgreSQL driver. |
| nx | 24.2.1 | MIT | Runs the workspace's tasks. |
| openid-client | 6.9.1 | MIT | Sign-in at OpenID Connect providers. A certified client, so that the checks of the protocol are not written here. |
| pg | 8.23.1 | MIT | PostgreSQL driver. |
| reflect-metadata | 0.2.2 | Apache-2.0 | Required peer of the framework. |
| rxjs | 7.8.2 | Apache-2.0 | Required peer of the framework. |
| typescript | 6.0.3 | Apache-2.0 | Type check. Pinned to 6, the newest this version of nx accepts. |

## Transitive

| Package | Version | Licence | Use |
|---|---|---|---|
| @borewit/text-codec | 0.2.3 | MIT | runtime |
| @clack/core | 1.4.3 | MIT | development |
| @clack/prompts | 1.7.0 | MIT | development |
| @emnapi/core | 1.11.3 | MIT | development |
| @emnapi/runtime | 1.11.3 | MIT | development |
| @emnapi/wasi-threads | 1.2.3 | MIT | development |
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 | development |
| @jest/diff-sequences | 30.3.0 | MIT | development |
| @js-sdsl/ordered-map | 4.4.2 | MIT | runtime |
| @lukeed/csprng | 1.1.0 | MIT | runtime |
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
| @standard-schema/spec | 1.1.0 | MIT | runtime |
| @tokenizer/inflate | 0.6.1 | MIT | runtime |
| @tokenizer/token | 1.0.0 | MIT | runtime |
| @tybys/wasm-util | 0.10.3 | MIT | development |
| @yarnpkg/lockfile | 1.1.0 | BSD-2-Clause | development |
| @zkochan/js-yaml | 0.0.7 | MIT | development |
| accepts | 2.0.0 | MIT | runtime |
| ansi-regex | 5.0.1 | MIT | runtime |
| ansi-styles | 4.3.0 | MIT | runtime |
| append-field | 1.0.0 | MIT | runtime |
| argparse | 2.0.1 | Python-2.0 | development |
| balanced-match | 4.0.3 | MIT | development |
| base64-js | 1.5.1 | MIT | development |
| bl | 4.1.0 | MIT | development |
| body-parser | 2.4.0 | MIT | runtime |
| brace-expansion | 5.0.13 | MIT | development |
| buffer | 5.7.1 | MIT | development |
| busboy | 1.6.0 | MIT | runtime |
| bytes | 3.1.2 | MIT | runtime |
| call-bind-apply-helpers | 1.0.2 | MIT | runtime |
| call-bound | 1.0.4 | MIT | runtime |
| cli-spinners | 2.6.1 | MIT | development |
| cliui | 8.0.1 | ISC | runtime |
| color-convert | 2.0.1 | MIT | runtime |
| color-name | 1.1.4 | MIT | runtime |
| content-disposition | 2.0.1 | MIT | runtime |
| content-type | 2.1.0 | MIT | runtime |
| cookie | 0.7.2 | MIT | runtime |
| cookie-signature | 1.2.2 | MIT | runtime |
| cors | 2.8.6 | MIT | runtime |
| debug | 4.4.3 | MIT | runtime |
| depd | 2.0.0 | MIT | runtime |
| dotenv | 16.4.7 | BSD-2-Clause | development |
| dotenv-expand | 12.0.3 | BSD-2-Clause | development |
| dunder-proto | 1.0.1 | MIT | runtime |
| ee-first | 1.1.1 | MIT | runtime |
| ejs | 5.0.1 | Apache-2.0 | development |
| emoji-regex | 8.0.0 | MIT | runtime |
| encodeurl | 2.0.3 | MIT | runtime |
| end-of-stream | 1.4.5 | MIT | development |
| es-define-property | 1.0.1 | MIT | runtime |
| es-errors | 1.3.0 | MIT | runtime |
| es-object-atoms | 1.1.2 | MIT | runtime |
| escalade | 3.2.0 | MIT | runtime |
| escape-html | 1.0.3 | MIT | runtime |
| escape-string-regexp | 1.0.5 | MIT | development |
| etag | 1.8.1 | MIT | runtime |
| express | 5.3.0 | MIT | runtime |
| fast-safe-stringify | 2.1.1 | MIT | runtime |
| fast-string-truncated-width | 3.0.3 | MIT | development |
| fast-string-width | 3.0.2 | MIT | development |
| fast-wrap-ansi | 0.2.0 | MIT | development |
| figures | 3.2.0 | MIT | development |
| file-type | 22.3.0 | MIT | runtime |
| finalhandler | 2.1.1 | MIT | runtime |
| forwarded | 0.2.0 | MIT | runtime |
| fresh | 2.0.0 | MIT | runtime |
| fs-constants | 1.0.0 | MIT | development |
| function-bind | 1.1.2 | MIT | runtime |
| get-caller-file | 2.0.5 | ISC | runtime |
| get-intrinsic | 1.3.0 | MIT | runtime |
| get-proto | 1.0.1 | MIT | runtime |
| gopd | 1.2.0 | MIT | runtime |
| has-symbols | 1.1.0 | MIT | runtime |
| hasown | 2.0.4 | MIT | runtime |
| http-errors | 2.0.1 | MIT | runtime |
| iconv-lite | 0.7.3 | MIT | runtime |
| ieee754 | 1.2.1 | BSD-3-Clause | runtime |
| ignore | 7.0.12 | MIT | development |
| inherits | 2.0.4 | ISC | development |
| ipaddr.js | 1.9.1 | MIT | runtime |
| is-fullwidth-code-point | 3.0.0 | MIT | runtime |
| is-promise | 4.0.0 | MIT | runtime |
| isexe | 2.0.0 | ISC | development |
| iterare | 1.2.1 | ISC | runtime |
| jose | 6.3.1 | MIT | runtime |
| json5 | 2.2.3 | MIT | development |
| jsonc-parser | 3.3.1 | MIT | development |
| lines-and-columns | 2.0.3 | MIT | development |
| load-esm | 1.0.3 | MIT | runtime |
| lodash.camelcase | 4.3.0 | MIT | runtime |
| long | 5.3.2 | Apache-2.0 | runtime |
| math-intrinsics | 1.1.0 | MIT | runtime |
| media-typer | 0.3.0 | MIT | runtime |
| media-typer | 1.1.1 | MIT | runtime |
| merge-descriptors | 2.0.0 | MIT | runtime |
| mime-db | 1.52.0 | MIT | runtime |
| mime-db | 1.54.0 | MIT | runtime |
| mime-types | 2.1.35 | MIT | runtime |
| mime-types | 3.0.2 | MIT | runtime |
| minimatch | 11.0.8 | BlueOak-1.0.0 | development |
| minimist | 1.2.8 | MIT | development |
| ms | 2.1.3 | MIT | runtime |
| multer | 2.5.0 | MIT | runtime |
| negotiator | 1.1.0 | MIT | runtime |
| npm-run-path | 4.0.1 | MIT | development |
| oauth4webapi | 3.8.9 | MIT | runtime |
| object-assign | 4.1.1 | MIT | runtime |
| object-inspect | 1.14.0 | MIT | runtime |
| on-finished | 2.4.2 | MIT | runtime |
| once | 1.4.0 | ISC | development |
| parseurl | 1.3.3 | MIT | runtime |
| path-key | 3.1.1 | MIT | development |
| path-to-regexp | 8.4.2 | MIT | runtime |
| pg-cloudflare | 1.4.1 | MIT | runtime |
| pg-connection-string | 2.14.1 | MIT | runtime |
| pg-int8 | 1.0.1 | ISC | runtime |
| pg-pool | 3.14.0 | MIT | runtime |
| pg-protocol | 1.16.1 | MIT | runtime |
| pg-types | 2.2.0 | MIT | runtime |
| pgpass | 1.0.5 | MIT | runtime |
| picocolors | 1.1.1 | ISC | development |
| postgres-array | 2.0.0 | MIT | runtime |
| postgres-bytea | 1.0.1 | MIT | runtime |
| postgres-date | 1.0.7 | MIT | runtime |
| postgres-interval | 1.2.0 | MIT | runtime |
| protobufjs | 7.6.6 | BSD-3-Clause | runtime |
| proxy-addr | 2.0.8 | MIT | runtime |
| qs | 6.17.2 | BSD-3-Clause | runtime |
| range-parser | 1.3.0 | MIT | runtime |
| raw-body | 3.0.2 | MIT | runtime |
| readable-stream | 3.6.2 | MIT | development |
| require-directory | 2.1.1 | MIT | runtime |
| resolve.exports | 2.0.3 | MIT | development |
| router | 2.3.0 | MIT | runtime |
| safe-buffer | 5.2.1 | MIT | development |
| safer-buffer | 2.1.2 | MIT | runtime |
| semver | 7.8.6 | ISC | development |
| send | 1.2.1 | MIT | runtime |
| serve-static | 2.2.1 | MIT | runtime |
| setprototypeof | 1.2.0 | ISC | runtime |
| side-channel | 1.1.1 | MIT | runtime |
| side-channel-list | 1.0.1 | MIT | runtime |
| side-channel-map | 1.0.1 | MIT | runtime |
| side-channel-weakmap | 1.0.2 | MIT | runtime |
| sisteransi | 1.0.5 | MIT | development |
| smol-toml | 1.9.0 | BSD-3-Clause | development |
| split2 | 4.2.0 | ISC | runtime |
| statuses | 2.0.2 | MIT | runtime |
| streamsearch | 1.1.0 | MIT | runtime |
| string-width | 4.2.3 | MIT | runtime |
| string_decoder | 1.3.0 | MIT | development |
| strip-ansi | 6.0.1 | MIT | runtime |
| strip-bom | 3.0.0 | MIT | development |
| strtok3 | 10.11.0 | MIT | runtime |
| tar-stream | 2.2.0 | MIT | development |
| tmp | 0.2.7 | MIT | development |
| toidentifier | 1.0.1 | MIT | runtime |
| token-types | 6.2.1 | MIT | runtime |
| tsconfig-paths | 4.2.0 | MIT | development |
| tslib | 2.9.1 | 0BSD | runtime |
| type-is | 1.6.18 | MIT | runtime |
| type-is | 2.1.0 | MIT | runtime |
| uid | 2.0.2 | MIT | runtime |
| uint8array-extras | 1.6.0 | MIT | runtime |
| undici | 7.30.1 | MIT | development |
| undici-types | 7.24.6 | MIT | runtime |
| unpipe | 1.0.0 | MIT | runtime |
| util-deprecate | 1.0.2 | MIT | development |
| vary | 1.1.2 | MIT | runtime |
| which | 3.0.1 | ISC | development |
| wrap-ansi | 7.0.0 | MIT | runtime |
| wrappy | 1.0.2 | ISC | development |
| xtend | 4.0.2 | MIT | runtime |
| y18n | 5.0.8 | ISC | runtime |
| yaml | 2.9.0 | ISC | development |
| yargs | 17.7.2 | MIT | development |
| yargs | 17.7.3 | MIT | runtime |
| yargs-parser | 21.1.1 | ISC | runtime |
