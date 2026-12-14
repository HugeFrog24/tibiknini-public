FROM node:24-alpine AS deps

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci --no-audit --no-fund

FROM deps AS build

# Copy source code
COPY . .

# Build the app
RUN npm run build

# Production stage
FROM node:24-alpine

WORKDIR /app

# Copy package files
COPY package*.json ./

# Install production dependencies only
RUN npm ci --omit=dev --no-audit --no-fund

# The runtime starts with Node directly, so it does not need the bundled npm CLI.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Copy built assets from build stage
COPY --from=build /app/build ./build
COPY --from=build /app/public ./public
COPY --from=build /app/presence ./presence
COPY --from=build /app/mail ./mail

EXPOSE 3000

CMD ["node", "node_modules/@react-router/serve/bin.js", "build/server/index.js"]
