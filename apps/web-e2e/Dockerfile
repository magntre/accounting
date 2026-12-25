FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
WORKDIR /work
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit
COPY apps/web-e2e apps/web-e2e
COPY apps/accounting/test/provider apps/accounting/test/provider
COPY libs/signin/test libs/signin/test
RUN mkdir /results /certificates /keys && chown pwuser:pwuser /results /certificates /keys
USER pwuser
