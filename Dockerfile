FROM node:22-alpine
LABEL org.opencontainers.image.source=https://github.com/by9w9mnpjp-web/Rezepept-Rechner-
LABEL org.opencontainers.image.description="Rezeptrechner Bäckerei Gath"
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY *.mjs ./
COPY fonts ./fonts
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "server.mjs"]
