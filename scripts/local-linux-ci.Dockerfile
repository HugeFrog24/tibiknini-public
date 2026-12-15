FROM node:24-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund
COPY . .
RUN npm audit --audit-level=moderate
RUN npm run typecheck
RUN npm run build
RUN npm run test:permissions && npm run test:password
