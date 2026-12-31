# The image for docker-compose.yml. Build it in this folder: docker build -t inkstead .
# Your keys (.env) and your blog (data/) never get in: only what is named below is copied.

# 1. The app and its packages. They are the same for every processor, so this part runs on the one of the computer that builds
FROM --platform=${BUILDPLATFORM:-linux/amd64} node:24-alpine AS app
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY LICENSE ./
COPY src ./src
COPY theme ./theme
COPY admin ./admin
# Any user may read the app, whatever rights the files had where the image is built
RUN mkdir /data && chmod -R a+rX /app

# 2. The image itself
FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4080
WORKDIR /app
COPY --from=app /app ./
COPY --from=app --chown=node:node /data ./data
# Not root. docker-compose.yml puts your own PUID and PGID in its place
USER node
EXPOSE 4080
HEALTHCHECK --interval=1m --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4080) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "src/server.js"]
