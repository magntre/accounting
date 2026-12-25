FROM node:24@sha256:94e2ee3f505eff24c7ce2b866a6df9285f9652c42c9beefd1070ec3effc13e1f
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY libs libs
COPY apps/connection-test apps/connection-test
USER node
ENTRYPOINT ["node", "apps/connection-test/src/check.ts"]
