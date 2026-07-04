FROM node:20-alpine AS builder
WORKDIR /app

# Copy root package.json and workspace package.jsons
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/scheduler/package.json ./apps/scheduler/

# Install all dependencies
RUN npm ci

# Copy source code
COPY packages/shared ./packages/shared
COPY apps/scheduler ./apps/scheduler

# Build shared and scheduler packages
RUN npm run build -w @scheduler/shared
RUN npm run build -w @scheduler/scheduler

FROM node:20-alpine AS runner
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/scheduler/package.json ./apps/scheduler/

# Install only production dependencies
RUN npm ci --omit=dev

# Copy compiled build artifacts
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/scheduler/dist ./packages/scheduler/dist

CMD ["npm", "start", "-w", "@scheduler/scheduler"]
