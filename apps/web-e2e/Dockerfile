FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21 AS deps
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
