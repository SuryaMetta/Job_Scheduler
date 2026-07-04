FROM node:20-alpine AS builder
WORKDIR /app

# Copy root package.json and workspace package.jsons
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/worker/package.json ./apps/worker/

# Install all dependencies
RUN npm ci

# Copy source code
COPY packages/shared ./packages/shared
COPY apps/worker ./apps/worker

# Build shared and worker packages
RUN npm run build -w @scheduler/shared
RUN npm run build -w @scheduler/worker

FROM node:20-alpine AS runner
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/worker/package.json ./apps/worker/

# Install only production dependencies
RUN npm ci --omit=dev

# Copy compiled build artifacts
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist

CMD ["npm", "start", "-w", "@scheduler/worker"]
