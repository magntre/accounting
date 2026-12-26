FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21 AS web
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY nx.json tsconfig.base.json ./
COPY libs/web libs/web
COPY libs/payroll-nz libs/payroll-nz
COPY apps/payroll-nz/src apps/payroll-nz/src
COPY libs/api libs/api
COPY libs/database libs/database
COPY libs/nz-values libs/nz-values
COPY libs/signin/src libs/signin/src
COPY apps/payroll-nz-web apps/payroll-nz-web
RUN NX_DAEMON=false npx --no-install nx build payroll-nz-web && chmod -R a+rX dist

FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY libs/api libs/api
COPY libs/database libs/database
COPY libs/platform libs/platform
COPY libs/nz-values libs/nz-values
COPY libs/payroll-nz libs/payroll-nz
COPY libs/signin/src libs/signin/src
COPY libs/web/src/routes.ts libs/web/src/errors.ts libs/web/src/
COPY proto/magntre/payroll proto/magntre/payroll
COPY apps/payroll-nz/src apps/payroll-nz/src
COPY apps/payroll-nz/migrations apps/payroll-nz/migrations
COPY --from=web /work/dist/apps/payroll-nz-web dist/apps/payroll-nz-web
RUN chmod -R a+rX package.json package-lock.json .npmrc apps libs proto
ENV PAYROLL_NZ_WEB_ROOT=/app/dist/apps/payroll-nz-web
USER node
ENTRYPOINT ["node", "apps/payroll-nz/src/main.ts"]
