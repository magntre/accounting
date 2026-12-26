FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21 AS deps
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.base.json ./

FROM deps AS web
COPY nx.json ./
COPY libs/api libs/api
COPY libs/web libs/web
COPY apps/web apps/web
RUN NX_DAEMON=false npx --no-install nx build web && chmod -R a+rX dist

FROM deps AS build
COPY libs/api libs/api
COPY libs/web/src/routes.ts libs/web/src/errors.ts libs/web/src/
COPY libs/database libs/database
COPY libs/signin/project.json libs/signin/tsconfig.json libs/signin/
COPY libs/signin/src libs/signin/src
COPY libs/assistant-access/src libs/assistant-access/src
COPY libs/platform libs/platform
COPY libs/ledger libs/ledger
COPY libs/platform-target libs/platform-target
COPY proto proto
COPY apps/accounting apps/accounting
RUN npx --no-install tsc -p apps/accounting/tsconfig.build.json && cp -R apps/accounting/migrations dist/apps/accounting/ \
  && mkdir -p dist/libs/platform dist/libs/ledger dist/libs/platform-target \
  && cp -R proto dist/ \
  && cp -R libs/platform-target/proto dist/libs/platform-target/ \
  && cp -R libs/platform/proto dist/libs/platform/ \
  && cp -R libs/ledger/proto dist/libs/ledger/ \
  && chmod -R a+rX dist

FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN chmod a+r package.json package-lock.json .npmrc && npm ci --omit=dev
COPY --from=build /work/dist dist
COPY --from=web /work/dist/apps/web dist/apps/web
ENV ACCOUNTING_WEB_ROOT=/app/dist/apps/web
USER node
ENTRYPOINT ["node", "dist/apps/accounting/src/main.js"]
