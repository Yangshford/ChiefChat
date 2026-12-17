FROM node:24-bookworm-slim
WORKDIR /opt/chiefchat
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
COPY server ./server
COPY deploy/backup.mjs ./backup.mjs
ENV HOST=0.0.0.0 PORT=8787 DATA_DIR=/data NODE_ENV=production
USER node
EXPOSE 8787
CMD ["node","server/main.mjs"]
