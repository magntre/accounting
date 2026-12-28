FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS deps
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

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN chmod a+r package.json package-lock.json .npmrc && npm ci --omit=dev
COPY --from=build /work/dist dist
COPY --from=web /work/dist/apps/web dist/apps/web
ENV ACCOUNTING_WEB_ROOT=/app/dist/apps/web
ARG ACCOUNTING_COMMIT
ENV ACCOUNTING_COMMIT=$ACCOUNTING_COMMIT
USER node
ENTRYPOINT ["node", "dist/apps/accounting/src/main.js"]
