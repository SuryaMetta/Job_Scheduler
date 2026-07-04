FROM node:20-alpine AS builder
WORKDIR /app

# Copy root package.json and workspace package.jsons
COPY package.json package-lock.json* ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/web/package.json ./apps/web/

# Install dependencies (all since we need typescript, vite, tailwind to build)
RUN npm ci

# Copy source code
COPY packages/shared ./packages/shared
COPY apps/web ./apps/web

# Build shared and web packages
RUN npm run build -w @scheduler/shared
RUN npm run build -w @scheduler/web

FROM nginx:stable-alpine AS runner
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
