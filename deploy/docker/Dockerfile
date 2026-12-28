FROM node:20-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY scripts ./scripts
COPY equipment_ledger.sql ./
COPY *.html ./

ENV PORT=3000 \
    STORAGE_DIR=/app/storage
RUN mkdir -p /app/storage/attachments

EXPOSE 3000
CMD ["node", "src/app.js"]
