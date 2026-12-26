# Package licences

Every npm package, direct or transitive, has a record here before it lands in
the repository. `package-lock.json` pins the exact versions, so this list can be
checked against it. A package's licence is read from its own `package.json`.

A test fails when a package that ships, or that `package.json` asks for, has no
row with its licence, and when a row names a package that is gone or a licence
it does not have. It does not compare versions, so that a dependency update
stays green until it adds, removes or relicenses a package.

## Approved licences

Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause, ISC, PostgreSQL. Anything else needs a decision first.

## Accepted at run time

`tslib` 2.9.1 (0BSD) comes with the application framework and is shipped: its
licence asks nothing of the person who receives it.

## Typeface

`@fontsource/source-sans-3` 5.3.2 (OFL-1.1) is shipped with the web files: the latin and latin extended letters of
Source Sans 3 in two weights. The build puts the licence text beside them.

OFL-1.1 is accepted for this typeface only.

## Accepted for development only

These come with `nx` and with the build tools of the web framework. Their licences are accepted for packages used only in
development, not for anything that runs or is shipped.

| Package | Version | Licence |
|---|---|---|
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 |
| argparse | 2.0.1 | Python-2.0 |
| caniuse-lite | 1.0.30001835 | CC-BY-4.0 |
| lightningcss (and its platform builds) | 1.33.0 | MPL-2.0 |
| lru-cache | 11.6.6 | BlueOak-1.0.0 |
| minimatch | 11.0.8 | BlueOak-1.0.0 |

## Images and tools

Pinned by digest or commit where they are named. An image holds more than the
software listed; it is run or used to build, not redistributed.

| Image or tool | Licence | Use |
|---|---|---|
| `postgres:19.0` | PostgreSQL | The database of an installation and of the tests. |
| `node:26` | MIT | Builds and runs accounting. |
| `golang:1.27.5-trixie` | BSD-3-Clause | Makes the connection test's certificates. |
| OpenSSL, inside those images | Apache-2.0 | Keys, certificates and secrets. |
| `mcr.microsoft.com/playwright:v1.66.1-noble` | Apache-2.0; each browser in it has its own licence | Runs the browser tests. |
| Core and ledger, built from source | Apache-2.0 | The platform services of an installation. |

## Accepted for testing only

MPL-2.0 is accepted for these two alone: they check the screens and are never in anything that ships.

| Package | Version | Licence |
|---|---|---|
| @axe-core/playwright | 4.14.1 | MPL-2.0 |
| axe-core | 4.14.1 | MPL-2.0 |

## Rehearsal with an assistant

`tools/rehearsal` has its own `package.json` and lock file and is never shipped. It asks for two
client libraries, so that the server is tried by code that is not ours; they are used by a person
before a release, not in CI. These are the packages they bring that no other table names.

| Package | Version | Licence |
|---|---|---|
| @hono/node-server | 2.2.0 | MIT |
| @modelcontextprotocol/client | 2.6.0 | Apache-2.0 |
| @modelcontextprotocol/sdk | 1.32.3 | MIT |
| @opentelemetry/api | 1.9.1 | Apache-2.0 |
| cross-spawn | 7.1.2 | MIT |
| eventsource | 3.0.7 | MIT |
| eventsource-parser | 3.1.1 | MIT |
| express-rate-limit | 8.7.6 | MIT |
| hono | 4.13.28 | MIT |
| ip-address | 10.7.8 | MIT |
| json-schema-typed | 8.0.2 | BSD-2-Clause |
| pkce-challenge | 5.0.2 | MIT |
| shebang-command | 2.0.0 | MIT |
| shebang-regex | 3.0.0 | MIT |
| zod-to-json-schema | 3.25.2 | ISC |

## Direct

| Package | Version | Licence | Reason |
|---|---|---|---|
| @angular/build | 22.3.2 | MIT | Builds the web app to static files. |
| @angular/cli | 22.3.2 | MIT | Runs the web build. |
| @angular/common | 22.3.4 | MIT | The web framework; bundled into the web files. |
| @angular/compiler | 22.3.4 | MIT | Compiles the web app's templates. |
| @angular/compiler-cli | 22.3.4 | MIT | Type check of the templates. |
| @angular/core | 22.3.4 | MIT | The web framework; bundled into the web files. |
| @angular/platform-browser | 22.3.4 | MIT | The web framework in a browser; bundled into the web files. |
| @angular/router | 22.3.4 | MIT | Addresses, titles and pages loaded on demand; bundled into the web files. |
| @axe-core/playwright | 4.14.1 | MPL-2.0 | Accessibility checks in the browser tests. |
| @fontsource/source-sans-3 | 5.3.2 | OFL-1.1 | The typeface, served by the app itself; see above. |
| @grpc/grpc-js | 1.14.7 | Apache-2.0 | gRPC to the core and the ledger; the framework's gRPC transport uses it. |
| @grpc/proto-loader | 0.8.1 | Apache-2.0 | Loads the platform's proto files at run time; the framework's gRPC transport uses it. |
| @nestjs/common | 12.7.6 | MIT | The application framework. |
| @nestjs/core | 12.7.6 | MIT | The application framework: the context that wires the parts. |
| @nestjs/platform-express | 12.7.6 | MIT | The framework's HTTPS listener for the browser interface. |
| @playwright/test | 1.66.1 | Apache-2.0 | Runs the browser tests. Development only. |
| @types/node | 26.6.12 | MIT | Types for Node. |
| @types/pg | 8.23.1 | MIT | Types for the PostgreSQL driver. |
| nx | 24.2.1 | MIT | Runs the workspace's tasks. |
| oidc-provider | 9.16.3 | MIT | The authorization server for assistants (ADR 0016). A certified implementation, so that the protocol is not written here. |
| openid-client | 6.9.1 | MIT | Sign-in at OpenID Connect providers. A certified client, so that the checks of the protocol are not written here. |
| pg | 8.23.1 | MIT | PostgreSQL driver. |
| reflect-metadata | 0.2.2 | Apache-2.0 | Required peer of the framework. |
| rxjs | 7.8.2 | Apache-2.0 | Required peer of the framework. |
| typescript | 6.0.3 | Apache-2.0 | Type check. Pinned to 6, the newest this version of nx accepts. |
| uqr | 0.1.3 | MIT | Draws the authenticator's QR code in the browser, so the secret goes nowhere else. No dependencies; bundled into the web files. |

## Transitive

| Package | Version | Licence | Use |
|---|---|---|---|
| @ampproject/remapping | 2.3.0 | Apache-2.0 | development |
| @angular-devkit/architect | 0.2203.2 | MIT | development |
| @angular-devkit/core | 22.3.2 | MIT | development |
| @angular-devkit/schematics | 22.3.2 | MIT | development |
| @babel/code-frame | 8.1.8 | MIT | development |
| @babel/compat-data | 8.1.7 | MIT | development |
| @babel/core | 8.1.0 | MIT | development |
| @babel/generator | 8.1.9 | MIT | development |
| @babel/helper-compilation-targets | 8.1.5 | MIT | development |
| @babel/helper-globals | 8.1.7 | MIT | development |
| @babel/helper-string-parser | 8.1.8 | MIT | development |
| @babel/helper-validator-identifier | 8.1.8 | MIT | development |
| @babel/helper-validator-option | 8.1.5 | MIT | development |
| @babel/helpers | 8.1.8 | MIT | development |
| @babel/parser | 8.1.9 | MIT | development |
| @babel/template | 8.1.5 | MIT | development |
| @babel/traverse | 8.1.8 | MIT | development |
| @babel/types | 8.1.8 | MIT | development |
| @borewit/text-codec | 0.2.3 | MIT | runtime |
| @bufbuild/protobuf | 2.17.0 | (Apache-2.0 AND BSD-3-Clause) | development |
| @clack/core | 1.4.3 | MIT | development |
| @clack/prompts | 1.7.0 | MIT | development |
| @emnapi/core | 1.11.3 | MIT | development |
| @emnapi/core | 2.0.0-alpha.6 | MIT | development |
| @emnapi/core | 2.0.0-beta.2 | MIT | development |
| @emnapi/runtime | 1.11.3 | MIT | development |
| @emnapi/runtime | 2.0.0-alpha.6 | MIT | development |
| @emnapi/runtime | 2.0.0-beta.2 | MIT | development |
| @emnapi/wasi-threads | 1.2.3 | MIT | development |
| @emnapi/wasi-threads | 2.2.0 | MIT | development |
| @esbuild/aix-ppc64 | 0.28.2 | MIT | development |
| @esbuild/android-arm | 0.28.2 | MIT | development |
| @esbuild/android-arm64 | 0.28.2 | MIT | development |
| @esbuild/android-x64 | 0.28.2 | MIT | development |
| @esbuild/darwin-arm64 | 0.28.2 | MIT | development |
| @esbuild/darwin-x64 | 0.28.2 | MIT | development |
| @esbuild/freebsd-arm64 | 0.28.2 | MIT | development |
| @esbuild/freebsd-x64 | 0.28.2 | MIT | development |
| @esbuild/linux-arm | 0.28.2 | MIT | development |
| @esbuild/linux-arm64 | 0.28.2 | MIT | development |
| @esbuild/linux-ia32 | 0.28.2 | MIT | development |
| @esbuild/linux-loong64 | 0.28.2 | MIT | development |
| @esbuild/linux-mips64el | 0.28.2 | MIT | development |
| @esbuild/linux-ppc64 | 0.28.2 | MIT | development |
| @esbuild/linux-riscv64 | 0.28.2 | MIT | development |
| @esbuild/linux-s390x | 0.28.2 | MIT | development |
| @esbuild/linux-x64 | 0.28.2 | MIT | development |
| @esbuild/netbsd-arm64 | 0.28.2 | MIT | development |
| @esbuild/netbsd-x64 | 0.28.2 | MIT | development |
| @esbuild/openbsd-arm64 | 0.28.2 | MIT | development |
| @esbuild/openbsd-x64 | 0.28.2 | MIT | development |
| @esbuild/openharmony-arm64 | 0.28.2 | MIT | development |
| @esbuild/sunos-x64 | 0.28.2 | MIT | development |
| @esbuild/win32-arm64 | 0.28.2 | MIT | development |
| @esbuild/win32-ia32 | 0.28.2 | MIT | development |
| @esbuild/win32-x64 | 0.28.2 | MIT | development |
| @harperfast/extended-iterable | 1.0.7 | Apache-2.0 | development |
| @inquirer/ansi | 2.1.2 | MIT | development |
| @inquirer/checkbox | 5.3.2 | MIT | development |
| @inquirer/confirm | 6.4.0 | MIT | development |
| @inquirer/core | 12.1.2 | MIT | development |
| @inquirer/editor | 5.5.1 | MIT | development |
| @inquirer/expand | 5.2.2 | MIT | development |
| @inquirer/external-editor | 3.1.2 | MIT | development |
| @inquirer/figures | 2.1.1 | MIT | development |
| @inquirer/input | 5.2.2 | MIT | development |
| @inquirer/number | 4.3.2 | MIT | development |
| @inquirer/password | 5.3.2 | MIT | development |
| @inquirer/prompts | 8.8.0 | MIT | development |
| @inquirer/rawlist | 5.4.2 | MIT | development |
| @inquirer/search | 4.4.2 | MIT | development |
| @inquirer/select | 5.3.2 | MIT | development |
| @inquirer/type | 4.3.0 | MIT | development |
| @inquirer/type | 4.3.2 | MIT | development |
| @isaacs/nonrecursive-glob-match | 1.1.0 | BlueOak-1.0.0 | development |
| @jest/diff-sequences | 30.3.0 | MIT | development |
| @jridgewell/gen-mapping | 0.3.13 | MIT | development |
| @jridgewell/gen-mapping | 0.4.0-beta.0 | MIT | development |
| @jridgewell/resolve-uri | 3.1.3 | MIT | development |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT | development |
| @jridgewell/trace-mapping | 0.3.31 | MIT | development |
| @js-sdsl/ordered-map | 4.4.2 | MIT | runtime |
| @listr2/prompt-adapter-inquirer | 4.3.4 | MIT | development |
| @lmdb/lmdb-darwin-arm64 | 3.5.9 | MIT | development |
| @lmdb/lmdb-darwin-x64 | 3.5.9 | MIT | development |
| @lmdb/lmdb-linux-arm | 3.5.9 | MIT | development |
| @lmdb/lmdb-linux-arm64 | 3.5.9 | MIT | development |
| @lmdb/lmdb-linux-x64 | 3.5.9 | MIT | development |
| @lmdb/lmdb-win32-arm64 | 3.5.9 | MIT | development |
| @lmdb/lmdb-win32-x64 | 3.5.9 | MIT | development |
| @lukeed/csprng | 1.1.0 | MIT | runtime |
| @modelcontextprotocol/core | 2.4.0 | Apache-2.0 | development |
| @modelcontextprotocol/server | 2.4.0 | Apache-2.0 | development |
| @msgpackr-extract/msgpackr-extract-darwin-arm64 | 3.0.7 | MIT | development |
| @msgpackr-extract/msgpackr-extract-darwin-x64 | 3.0.7 | MIT | development |
| @msgpackr-extract/msgpackr-extract-linux-arm | 3.0.7 | MIT | development |
| @msgpackr-extract/msgpackr-extract-linux-arm64 | 3.0.7 | MIT | development |
| @msgpackr-extract/msgpackr-extract-linux-x64 | 3.0.7 | MIT | development |
| @msgpackr-extract/msgpackr-extract-win32-x64 | 3.0.7 | MIT | development |
| @napi-rs/nice | 1.1.1 | MIT | development |
| @napi-rs/nice-android-arm-eabi | 1.1.1 | MIT | development |
| @napi-rs/nice-android-arm64 | 1.1.1 | MIT | development |
| @napi-rs/nice-darwin-arm64 | 1.1.1 | MIT | development |
| @napi-rs/nice-darwin-x64 | 1.1.1 | MIT | development |
| @napi-rs/nice-freebsd-x64 | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-arm-gnueabihf | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-arm64-gnu | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-arm64-musl | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-ppc64-gnu | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-riscv64-gnu | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-s390x-gnu | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-x64-gnu | 1.1.1 | MIT | development |
| @napi-rs/nice-linux-x64-musl | 1.1.1 | MIT | development |
| @napi-rs/nice-openharmony-arm64 | 1.1.1 | MIT | development |
| @napi-rs/nice-win32-arm64-msvc | 1.1.1 | MIT | development |
| @napi-rs/nice-win32-ia32-msvc | 1.1.1 | MIT | development |
| @napi-rs/nice-win32-x64-msvc | 1.1.1 | MIT | development |
| @napi-rs/wasm-runtime | 1.2.6 | MIT | development |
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
| @oxc-parser/binding-android-arm-eabi | 0.158.0 | MIT | development |
| @oxc-parser/binding-android-arm64 | 0.158.0 | MIT | development |
| @oxc-parser/binding-darwin-arm64 | 0.158.0 | MIT | development |
| @oxc-parser/binding-darwin-x64 | 0.158.0 | MIT | development |
| @oxc-parser/binding-freebsd-x64 | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-arm-gnueabihf | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-arm-musleabihf | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-arm64-gnu | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-arm64-musl | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-ppc64-gnu | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-riscv64-gnu | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-riscv64-musl | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-s390x-gnu | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-x64-gnu | 0.158.0 | MIT | development |
| @oxc-parser/binding-linux-x64-musl | 0.158.0 | MIT | development |
| @oxc-parser/binding-openharmony-arm64 | 0.158.0 | MIT | development |
| @oxc-parser/binding-wasm32-wasi | 0.158.0 | MIT | development |
| @oxc-parser/binding-win32-arm64-msvc | 0.158.0 | MIT | development |
| @oxc-parser/binding-win32-ia32-msvc | 0.158.0 | MIT | development |
| @oxc-parser/binding-win32-x64-msvc | 0.158.0 | MIT | development |
| @oxc-project/types | 0.156.0 | MIT | development |
| @oxc-project/types | 0.157.0 | MIT | development |
| @oxc-project/types | 0.158.0 | MIT | development |
| @parcel/watcher | 2.6.0 | MIT | development |
| @parcel/watcher-android-arm64 | 2.6.0 | MIT | development |
| @parcel/watcher-darwin-arm64 | 2.6.0 | MIT | development |
| @parcel/watcher-darwin-x64 | 2.6.0 | MIT | development |
| @parcel/watcher-freebsd-x64 | 2.6.0 | MIT | development |
| @parcel/watcher-linux-arm-glibc | 2.6.0 | MIT | development |
| @parcel/watcher-linux-arm-musl | 2.6.0 | MIT | development |
| @parcel/watcher-linux-arm64-glibc | 2.6.0 | MIT | development |
| @parcel/watcher-linux-arm64-musl | 2.6.0 | MIT | development |
| @parcel/watcher-linux-x64-glibc | 2.6.0 | MIT | development |
| @parcel/watcher-linux-x64-musl | 2.6.0 | MIT | development |
| @parcel/watcher-win32-arm64 | 2.6.0 | MIT | development |
| @parcel/watcher-win32-x64 | 2.6.0 | MIT | development |
| @protobufjs/aspromise | 1.1.2 | BSD-3-Clause | runtime |
| @protobufjs/base64 | 1.1.2 | BSD-3-Clause | runtime |
| @protobufjs/codegen | 2.0.5 | BSD-3-Clause | runtime |
| @protobufjs/eventemitter | 1.1.1 | BSD-3-Clause | runtime |
| @protobufjs/fetch | 1.1.1 | BSD-3-Clause | runtime |
| @protobufjs/float | 1.0.2 | BSD-3-Clause | runtime |
| @protobufjs/path | 1.1.2 | BSD-3-Clause | runtime |
| @protobufjs/pool | 1.1.0 | BSD-3-Clause | runtime |
| @protobufjs/utf8 | 1.1.2 | BSD-3-Clause | runtime |
| @rolldown/binding-android-arm-eabi | 1.2.19 | MIT | development |
| @rolldown/binding-android-arm-eabi | 1.3.1 | MIT | development |
| @rolldown/binding-android-arm64 | 1.2.19 | MIT | development |
| @rolldown/binding-android-arm64 | 1.3.1 | MIT | development |
| @rolldown/binding-darwin-arm64 | 1.2.19 | MIT | development |
| @rolldown/binding-darwin-arm64 | 1.3.1 | MIT | development |
| @rolldown/binding-darwin-x64 | 1.2.19 | MIT | development |
| @rolldown/binding-darwin-x64 | 1.3.1 | MIT | development |
| @rolldown/binding-freebsd-x64 | 1.2.19 | MIT | development |
| @rolldown/binding-freebsd-x64 | 1.3.1 | MIT | development |
| @rolldown/binding-linux-arm-gnueabihf | 1.2.19 | MIT | development |
| @rolldown/binding-linux-arm-gnueabihf | 1.3.1 | MIT | development |
| @rolldown/binding-linux-arm64-gnu | 1.2.19 | MIT | development |
| @rolldown/binding-linux-arm64-gnu | 1.3.1 | MIT | development |
| @rolldown/binding-linux-arm64-musl | 1.2.19 | MIT | development |
| @rolldown/binding-linux-arm64-musl | 1.3.1 | MIT | development |
| @rolldown/binding-linux-ppc64-gnu | 1.2.19 | MIT | development |
| @rolldown/binding-linux-ppc64-gnu | 1.3.1 | MIT | development |
| @rolldown/binding-linux-s390x-gnu | 1.2.19 | MIT | development |
| @rolldown/binding-linux-s390x-gnu | 1.3.1 | MIT | development |
| @rolldown/binding-linux-x64-gnu | 1.2.19 | MIT | development |
| @rolldown/binding-linux-x64-gnu | 1.3.1 | MIT | development |
| @rolldown/binding-linux-x64-musl | 1.2.19 | MIT | development |
| @rolldown/binding-linux-x64-musl | 1.3.1 | MIT | development |
| @rolldown/binding-openharmony-arm64 | 1.2.19 | MIT | development |
| @rolldown/binding-openharmony-arm64 | 1.3.1 | MIT | development |
| @rolldown/binding-wasm32-wasi | 1.2.19 | MIT | development |
| @rolldown/binding-wasm32-wasi | 1.3.1 | MIT | development |
| @rolldown/binding-win32-arm64-msvc | 1.2.19 | MIT | development |
| @rolldown/binding-win32-arm64-msvc | 1.3.1 | MIT | development |
| @rolldown/binding-win32-x64-msvc | 1.2.19 | MIT | development |
| @rolldown/binding-win32-x64-msvc | 1.3.1 | MIT | development |
| @rolldown/pluginutils | 1.1.2 | MIT | development |
| @schematics/angular | 22.3.2 | MIT | development |
| @standard-schema/spec | 1.1.0 | MIT | runtime |
| @tokenizer/inflate | 0.6.1 | MIT | runtime |
| @tokenizer/token | 1.0.0 | MIT | runtime |
| @tybys/wasm-util | 0.10.3 | MIT | development |
| @types/gensync | 1.0.5 | MIT | development |
| @types/jsesc | 3.0.3 | MIT | development |
| @vitejs/plugin-basic-ssl | 2.3.0 | MIT | development |
| @yarnpkg/lockfile | 1.1.0 | BSD-2-Clause | development |
| @yuku-toolchain/darwin-arm64 | 0.27.0 | MIT | development |
| @yuku-toolchain/darwin-x64 | 0.27.0 | MIT | development |
| @yuku-toolchain/linux-arm64 | 0.27.0 | MIT | development |
| @yuku-toolchain/linux-x64 | 0.27.0 | MIT | development |
| @yuku-toolchain/win32-arm64 | 0.27.0 | MIT | development |
| @yuku-toolchain/win32-x64 | 0.27.0 | MIT | development |
| @zkochan/js-yaml | 0.0.7 | MIT | development |
| accepts | 1.3.9 | MIT | runtime |
| accepts | 2.0.0 | MIT | runtime |
| agent-base | 9.0.0 | MIT | development |
| ajv | 8.20.0 | MIT | development |
| ajv-formats | 3.0.1 | MIT | development |
| ansi-escapes | 7.3.0 | MIT | development |
| ansi-regex | 5.0.1 | MIT | runtime |
| ansi-regex | 6.6.0 | MIT | development |
| ansi-styles | 4.3.0 | MIT | runtime |
| ansi-styles | 6.2.3 | MIT | development |
| ansi-styles | 7.0.0 | MIT | development |
| append-field | 1.0.0 | MIT | runtime |
| argparse | 2.0.1 | Python-2.0 | development |
| balanced-match | 4.0.3 | MIT | development |
| base64-js | 1.5.1 | MIT | development |
| baseline-browser-mapping | 2.11.46 | Apache-2.0 | development |
| beasties | 0.5.5 | Apache-2.0 | development |
| bl | 4.1.0 | MIT | development |
| body-parser | 2.4.0 | MIT | runtime |
| boolbase | 2.0.0 | ISC | development |
| brace-expansion | 5.0.13 | MIT | development |
| browserslist | 4.30.0 | MIT | development |
| buffer | 5.7.1 | MIT | development |
| buffer-from | 1.1.2 | MIT | development |
| busboy | 1.6.0 | MIT | runtime |
| bytes | 3.1.2 | MIT | runtime |
| call-bind-apply-helpers | 1.0.2 | MIT | runtime |
| call-bound | 1.0.4 | MIT | runtime |
| caniuse-lite | 1.0.30001835 | CC-BY-4.0 | development |
| chalk | 6.0.1 | MIT | development |
| chardet | 2.2.2 | MIT | development |
| chokidar | 5.0.0 | MIT | development |
| chokidar | 6.0.0 | MIT | development |
| cli-cursor | 5.0.0 | MIT | development |
| cli-spinners | 2.6.1 | MIT | development |
| cli-spinners | 3.4.0 | MIT | development |
| cli-truncate | 6.2.1 | MIT | development |
| cli-width | 4.1.0 | ISC | development |
| cliui | 8.0.1 | ISC | runtime |
| cliui | 9.0.1 | ISC | development |
| color-convert | 2.0.1 | MIT | runtime |
| color-name | 1.1.4 | MIT | runtime |
| colorjs.io | 0.7.1 | MIT | development |
| content-disposition | 1.0.1 | MIT | runtime |
| content-disposition | 2.0.1 | MIT | runtime |
| content-type | 1.0.5 | MIT | runtime |
| content-type | 2.1.0 | MIT | runtime |
| convert-source-map | 1.9.0 | MIT | development |
| convert-source-map | 2.0.0 | MIT | development |
| cookie | 0.7.2 | MIT | runtime |
| cookie-signature | 1.2.2 | MIT | runtime |
| cookies | 0.9.2 | MIT | runtime |
| cors | 2.8.6 | MIT | runtime |
| css-select | 7.0.0 | BSD-2-Clause | development |
| css-what | 8.1.0 | BSD-2-Clause | development |
| debug | 4.4.3 | MIT | runtime |
| deep-equal | 1.0.1 | MIT | runtime |
| delegates | 1.0.0 | MIT | runtime |
| depd | 1.1.2 | MIT | runtime |
| depd | 2.0.0 | MIT | runtime |
| destroy | 1.2.0 | MIT | runtime |
| detect-libc | 2.1.2 | Apache-2.0 | development |
| dom-serializer | 3.2.0 | MIT | development |
| domelementtype | 3.0.0 | BSD-2-Clause | development |
| domhandler | 6.0.1 | BSD-2-Clause | development |
| domutils | 4.1.2 | BSD-2-Clause | development |
| dotenv | 16.4.7 | BSD-2-Clause | development |
| dotenv-expand | 12.0.3 | BSD-2-Clause | development |
| dts-resolver | 3.0.0 | MIT | development |
| dunder-proto | 1.0.1 | MIT | runtime |
| ee-first | 1.1.1 | MIT | runtime |
| ejs | 5.0.1 | Apache-2.0 | development |
| electron-to-chromium | 1.5.515 | ISC | development |
| emoji-regex | 8.0.0 | MIT | runtime |
| emoji-regex | 10.6.0 | MIT | development |
| empathic | 2.1.0 | MIT | development |
| encodeurl | 2.0.3 | MIT | runtime |
| end-of-stream | 1.4.5 | MIT | development |
| entities | 8.1.0 | BSD-2-Clause | development |
| entities | 9.0.0 | BSD-2-Clause | development |
| environment | 1.1.0 | MIT | development |
| es-define-property | 1.0.1 | MIT | runtime |
| es-errors | 1.3.0 | MIT | runtime |
| es-object-atoms | 1.1.2 | MIT | runtime |
| esbuild | 0.28.2 | MIT | development |
| escalade | 3.2.0 | MIT | runtime |
| escape-html | 1.0.3 | MIT | runtime |
| escape-string-regexp | 1.0.5 | MIT | development |
| etag | 1.8.1 | MIT | runtime |
| express | 5.3.0 | MIT | runtime |
| fast-deep-equal | 3.1.3 | MIT | development |
| fast-safe-stringify | 2.1.1 | MIT | runtime |
| fast-string-truncated-width | 3.0.3 | MIT | development |
| fast-string-width | 3.0.2 | MIT | development |
| fast-uri | 3.1.9 | BSD-3-Clause | development |
| fast-wrap-ansi | 0.2.0 | MIT | development |
| fdir | 6.5.0 | MIT | development |
| figures | 3.2.0 | MIT | development |
| file-type | 22.3.0 | MIT | runtime |
| finalhandler | 2.1.1 | MIT | runtime |
| flru | 1.0.2 | MIT | development |
| forwarded | 0.2.0 | MIT | runtime |
| fresh | 0.5.2 | MIT | runtime |
| fresh | 2.0.0 | MIT | runtime |
| fs-constants | 1.0.0 | MIT | development |
| fsevents | 2.3.3 | MIT | development |
| function-bind | 1.1.2 | MIT | runtime |
| gensync | 1.0.0-beta.2 | MIT | development |
| get-caller-file | 2.0.5 | ISC | runtime |
| get-east-asian-width | 1.7.0 | MIT | development |
| get-intrinsic | 1.3.0 | MIT | runtime |
| get-proto | 1.0.1 | MIT | runtime |
| get-tsconfig | 5.0.0-beta.6 | MIT | development |
| gopd | 1.2.0 | MIT | runtime |
| has-flag | 4.0.0 | MIT | development |
| has-symbols | 1.1.0 | MIT | runtime |
| hasown | 2.0.4 | MIT | runtime |
| hosted-git-info | 10.1.1 | ISC | development |
| htmlparser2 | 12.0.0 | MIT | development |
| http-assert | 1.5.0 | MIT | runtime |
| http-errors | 1.8.1 | MIT | runtime |
| http-errors | 2.0.1 | MIT | runtime |
| https-proxy-agent | 9.1.0 | MIT | development |
| iconv-lite | 0.7.3 | MIT | runtime |
| ieee754 | 1.2.1 | BSD-3-Clause | runtime |
| ignore | 7.0.12 | MIT | development |
| immutable | 5.2.1 | MIT | development |
| import-meta-resolve | 4.2.0 | MIT | development |
| inherits | 2.0.4 | ISC | runtime |
| ipaddr.js | 1.9.1 | MIT | runtime |
| is-extglob | 2.1.1 | MIT | development |
| is-fullwidth-code-point | 3.0.0 | MIT | runtime |
| is-fullwidth-code-point | 5.1.0 | MIT | development |
| is-glob | 4.0.3 | MIT | development |
| is-interactive | 2.0.0 | MIT | development |
| is-promise | 4.0.0 | MIT | runtime |
| is-unicode-supported | 2.1.0 | MIT | development |
| isexe | 2.0.0 | ISC | development |
| iterare | 1.2.1 | ISC | runtime |
| jose | 6.3.1 | MIT | runtime |
| js-tokens | 10.0.3 | MIT | development |
| jsesc | 3.1.0 | MIT | development |
| json-schema-traverse | 1.0.0 | MIT | development |
| json5 | 2.2.3 | MIT | development |
| jsonc-parser | 3.3.1 | MIT | development |
| keygrip | 1.1.0 | MIT | runtime |
| koa | 3.3.1 | MIT | runtime |
| koa-compose | 4.3.1 | MIT | runtime |
| lightningcss | 1.33.0 | MPL-2.0 | development |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 | development |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 | development |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 | development |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 | development |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 | development |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 | development |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 | development |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 | development |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 | development |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 | development |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 | development |
| lines-and-columns | 2.0.3 | MIT | development |
| listr2 | 11.4.1 | MIT | development |
| lmdb | 3.5.9 | MIT | development |
| load-esm | 1.0.3 | MIT | runtime |
| lodash.camelcase | 4.3.0 | MIT | runtime |
| log-symbols | 7.0.1 | MIT | development |
| log-update | 8.0.0 | MIT | development |
| long | 5.3.2 | Apache-2.0 | runtime |
| lru-cache | 11.6.6 | BlueOak-1.0.0 | development |
| magic-string | 1.4.5 | MIT | development |
| math-intrinsics | 1.1.0 | MIT | runtime |
| media-typer | 0.3.0 | MIT | runtime |
| media-typer | 1.1.1 | MIT | runtime |
| merge-descriptors | 2.0.0 | MIT | runtime |
| mime-db | 1.52.0 | MIT | runtime |
| mime-db | 1.54.0 | MIT | runtime |
| mime-types | 2.1.35 | MIT | runtime |
| mime-types | 3.0.2 | MIT | runtime |
| mimic-function | 5.0.1 | MIT | development |
| minimatch | 11.0.8 | BlueOak-1.0.0 | development |
| minimist | 1.2.8 | MIT | development |
| mrmime | 2.0.1 | MIT | development |
| ms | 2.1.3 | MIT | runtime |
| msgpackr | 1.12.1 | MIT | development |
| msgpackr-extract | 3.0.7 | MIT | development |
| multer | 2.5.0 | MIT | runtime |
| mute-stream | 3.0.0 | ISC | development |
| nanoid | 3.3.20 | MIT | development |
| negotiator | 0.6.5 | MIT | runtime |
| negotiator | 1.1.0 | MIT | runtime |
| node-addon-api | 6.1.0 | MIT | development |
| node-addon-api | 7.1.1 | MIT | development |
| node-gyp-build-optional-packages | 5.2.2 | MIT | development |
| node-releases | 2.0.71 | MIT | development |
| npm-package-arg | 14.0.0 | ISC | development |
| npm-run-path | 4.0.1 | MIT | development |
| nth-check | 3.0.1 | BSD-2-Clause | development |
| oauth4webapi | 3.8.9 | MIT | runtime |
| object-assign | 4.1.1 | MIT | runtime |
| object-inspect | 1.14.0 | MIT | runtime |
| obug | 3.0.0 | MIT | development |
| on-finished | 2.4.2 | MIT | runtime |
| once | 1.4.0 | ISC | runtime |
| onetime | 7.0.0 | MIT | development |
| ora | 10.0.0 | MIT | development |
| ordered-binary | 1.6.3 | MIT | development |
| oxc-parser | 0.158.0 | MIT | development |
| parse5 | 8.1.1 | MIT | development |
| parse5-html-rewriting-stream | 8.1.1 | MIT | development |
| parse5-sax-parser | 8.0.1 | MIT | development |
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
| picomatch | 4.0.7 | MIT | development |
| piscina | 5.3.2 | MIT | development |
| playwright | 1.66.1 | Apache-2.0 | development |
| playwright-core | 1.66.1 | Apache-2.0 | development |
| postcss | 8.5.35 | MIT | development |
| postcss-media-query-parser | 0.2.3 | MIT | development |
| postcss-safe-parser | 7.1.0 | MIT | development |
| postgres-array | 2.0.0 | MIT | runtime |
| postgres-bytea | 1.0.1 | MIT | runtime |
| postgres-date | 1.0.7 | MIT | runtime |
| postgres-interval | 1.2.0 | MIT | runtime |
| proc-log | 7.0.0 | ISC | development |
| protobufjs | 7.6.6 | BSD-3-Clause | runtime |
| proxy-addr | 2.0.8 | MIT | runtime |
| proxy-agent-negotiate | 1.1.0 | MIT | development |
| qs | 6.17.2 | BSD-3-Clause | runtime |
| range-parser | 1.3.0 | MIT | runtime |
| raw-body | 3.0.2 | MIT | runtime |
| readable-stream | 3.6.2 | MIT | development |
| readdirp | 5.1.1 | MIT | development |
| require-directory | 2.1.1 | MIT | runtime |
| require-from-string | 2.0.2 | MIT | development |
| resolve-pkg-maps | 1.0.0 | MIT | development |
| resolve.exports | 2.0.3 | MIT | development |
| restore-cursor | 5.1.0 | MIT | development |
| rolldown | 1.2.19 | MIT | development |
| rolldown | 1.3.1 | MIT | development |
| rolldown-plugin-dts | 0.30.1 | MIT | development |
| router | 2.3.0 | MIT | runtime |
| safe-buffer | 5.2.1 | MIT | development |
| safer-buffer | 2.1.2 | MIT | runtime |
| sass | 1.108.2 | MIT | development |
| sass-embedded | 1.108.2 | MIT | development |
| sass-embedded-all-unknown | 1.108.2 | MIT | development |
| sass-embedded-android-arm | 1.108.2 | MIT | development |
| sass-embedded-android-arm64 | 1.108.2 | MIT | development |
| sass-embedded-android-riscv64 | 1.108.2 | MIT | development |
| sass-embedded-android-x64 | 1.108.2 | MIT | development |
| sass-embedded-darwin-arm64 | 1.108.2 | MIT | development |
| sass-embedded-darwin-x64 | 1.108.2 | MIT | development |
| sass-embedded-linux-arm | 1.108.2 | MIT | development |
| sass-embedded-linux-arm64 | 1.108.2 | MIT | development |
| sass-embedded-linux-musl-arm | 1.108.2 | MIT | development |
| sass-embedded-linux-musl-arm64 | 1.108.2 | MIT | development |
| sass-embedded-linux-musl-riscv64 | 1.108.2 | MIT | development |
| sass-embedded-linux-musl-x64 | 1.108.2 | MIT | development |
| sass-embedded-linux-riscv64 | 1.108.2 | MIT | development |
| sass-embedded-linux-x64 | 1.108.2 | MIT | development |
| sass-embedded-unknown-all | 1.108.2 | MIT | development |
| sass-embedded-win32-arm64 | 1.108.2 | MIT | development |
| sass-embedded-win32-x64 | 1.108.2 | MIT | development |
| semver | 7.8.6 | ISC | development |
| send | 1.2.1 | MIT | runtime |
| serve-static | 2.2.1 | MIT | runtime |
| setprototypeof | 1.2.0 | ISC | runtime |
| side-channel | 1.1.1 | MIT | runtime |
| side-channel-list | 1.0.1 | MIT | runtime |
| side-channel-map | 1.0.1 | MIT | runtime |
| side-channel-weakmap | 1.0.2 | MIT | runtime |
| signal-exit | 4.1.0 | ISC | development |
| sisteransi | 1.0.5 | MIT | development |
| slice-ansi | 9.0.1 | MIT | development |
| slice-ansi | 10.0.1 | MIT | development |
| smol-toml | 1.9.0 | BSD-3-Clause | development |
| source-map | 0.6.1 | BSD-3-Clause | development |
| source-map | 0.8.0 | BSD-3-Clause | development |
| source-map-js | 1.3.0 | BSD-3-Clause | development |
| source-map-support | 0.5.21 | MIT | development |
| split2 | 4.2.0 | ISC | runtime |
| statuses | 1.5.0 | MIT | runtime |
| statuses | 2.0.2 | MIT | runtime |
| stdin-discarder | 0.3.2 | MIT | development |
| streamsearch | 1.1.0 | MIT | runtime |
| string-width | 4.2.3 | MIT | runtime |
| string-width | 7.2.0 | MIT | development |
| string-width | 8.3.0 | MIT | development |
| string_decoder | 1.3.0 | MIT | development |
| strip-ansi | 6.0.1 | MIT | runtime |
| strip-ansi | 7.2.0 | MIT | development |
| strip-bom | 3.0.0 | MIT | development |
| strtok3 | 10.11.0 | MIT | runtime |
| supports-color | 8.1.1 | MIT | development |
| sync-child-process | 1.1.1 | MIT | development |
| sync-message-port | 1.2.0 | MIT | development |
| tar-stream | 2.2.0 | MIT | development |
| tinyglobby | 0.2.17 | MIT | development |
| tmp | 0.2.7 | MIT | development |
| toidentifier | 1.0.1 | MIT | runtime |
| token-types | 6.2.1 | MIT | runtime |
| tsconfig-paths | 4.2.0 | MIT | development |
| tslib | 2.9.1 | 0BSD | runtime |
| tsscmp | 1.0.6 | MIT | runtime |
| type-is | 1.6.18 | MIT | runtime |
| type-is | 2.1.0 | MIT | runtime |
| uid | 2.0.2 | MIT | runtime |
| uint8array-extras | 1.6.0 | MIT | runtime |
| undici | 7.30.1 | MIT | development |
| undici-types | 8.9.0 | MIT | runtime |
| unpipe | 1.0.0 | MIT | runtime |
| update-browserslist-db | 1.4.1 | MIT | development |
| util-deprecate | 1.0.2 | MIT | development |
| validate-npm-package-name | 8.0.0 | ISC | development |
| varint | 6.0.0 | MIT | development |
| vary | 1.1.2 | MIT | runtime |
| verkit | 0.5.0 | MIT | development |
| vite | 8.3.8 | MIT | development |
| weak-lru-cache | 1.2.3 | MIT | development |
| which | 3.0.1 | ISC | development |
| wrap-ansi | 7.0.0 | MIT | runtime |
| wrap-ansi | 9.0.2 | MIT | development |
| wrap-ansi | 10.0.2 | MIT | development |
| wrappy | 1.0.2 | ISC | runtime |
| xtend | 4.0.2 | MIT | runtime |
| xxhash-wasm | 1.1.0 | MIT | development |
| y18n | 5.0.8 | ISC | runtime |
| yaml | 2.9.0 | ISC | development |
| yargs | 17.7.2 | MIT | development |
| yargs | 17.7.3 | MIT | runtime |
| yargs | 18.2.0 | MIT | development |
| yargs | 18.2.1 | MIT | development |
| yargs-parser | 21.1.1 | ISC | runtime |
| yargs-parser | 22.0.1 | ISC | development |
| yoctocolors | 2.2.0 | MIT | development |
| yuku | 0.27.0 | MIT | development |
| zod | 4.6.7 | MIT | development |
