FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY libs libs
COPY apps/connection-test apps/connection-test
RUN chmod -R a+rX package.json package-lock.json .npmrc apps libs
USER node
ENTRYPOINT ["node", "apps/connection-test/src/check.ts"]
