FROM node:24@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f AS deps
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
WORKDIR /work
COPY package.json ./
COPY --from=deps /work/node_modules/@playwright node_modules/@playwright
COPY --from=deps /work/node_modules/playwright node_modules/playwright
COPY --from=deps /work/node_modules/playwright-core node_modules/playwright-core
COPY --from=deps /work/node_modules/@axe-core node_modules/@axe-core
COPY --from=deps /work/node_modules/axe-core node_modules/axe-core
COPY apps/web-e2e apps/web-e2e
RUN mkdir /results /certificates /keys && chown pwuser:pwuser /results /certificates /keys
USER pwuser
