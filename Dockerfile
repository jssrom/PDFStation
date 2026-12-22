# PDF Station on your own server. Everything still happens in the visitor's browser:
# this only hands out the page. Build: docker build -t pdfstation . Run: docker run -p 8080:8080 pdfstation
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Browsers for tests are not needed here.
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /site
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY scripts/serve.mjs LICENSE ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
CMD ["node", "serve.mjs", "dist"]
