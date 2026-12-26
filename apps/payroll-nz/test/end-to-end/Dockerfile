FROM node:26@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY libs libs
COPY proto proto
COPY apps/payroll-nz apps/payroll-nz
USER node
ENTRYPOINT ["node"]
