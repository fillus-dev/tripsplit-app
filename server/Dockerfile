FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js db.js split.js ai.js receipt.js push.js ./
COPY public ./public
ENV NODE_ENV=production PORT=4300 DB_PATH=/app/data/tripsplit.db
EXPOSE 4300
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
