FROM node:25@sha256:78839ac448c23517f8eab2e8f7943d9b4f73979eb7f8bed2c73dbf72ff869e7b
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY libs libs
COPY apps/connection-test apps/connection-test
USER node
ENTRYPOINT ["node", "apps/connection-test/src/check.ts"]
