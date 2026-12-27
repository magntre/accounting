FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS deps
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
WORKDIR /work
COPY package.json ./
COPY --from=deps /work/node_modules/@playwright/test node_modules/@playwright/test
COPY --from=deps /work/node_modules/playwright node_modules/playwright
COPY --from=deps /work/node_modules/playwright-core node_modules/playwright-core
COPY --from=deps /work/node_modules/@axe-core/playwright node_modules/@axe-core/playwright
COPY --from=deps /work/node_modules/axe-core node_modules/axe-core
COPY apps/web-e2e apps/web-e2e
COPY apps/accounting/test/provider apps/accounting/test/provider
COPY libs/signin/test libs/signin/test
RUN mkdir /results /certificates /keys && chown pwuser:pwuser /results /certificates /keys
USER pwuser
