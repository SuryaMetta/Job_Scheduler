FROM node:20-alpine AS builder
WORKDIR /app

# Copy root package.json and workspace package.jsons
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/

# Install all dependencies (including devDependencies for build)
RUN npm ci

# Copy source code
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api

# Build shared and api packages
RUN npm run build -w @scheduler/shared
RUN npm run build -w @scheduler/api

FROM node:20-alpine AS runner
WORKDIR /app

COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/

# Install only production dependencies
RUN npm ci --omit=dev

# Copy compiled build artifacts from builder stage
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist

EXPOSE 3000
ENV PORT=3000
CMD ["npm", "start", "-w", "@scheduler/api"]
