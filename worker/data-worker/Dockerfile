# Smart Data worker (its own Railway service from this repo): Settings -> Build -> Dockerfile path = worker/data-worker/Dockerfile.
# Variables (set on the service, never in the repo): NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OAUTH_TOKEN_ENCRYPTION_KEY (to read the HubSpot key),
# APOLLO_API_KEY, LUSHA_API_KEY, MILLION_VERIFIER_API_KEY, ZEROBOUNCE_API_KEY. Optional DATA_WORKER_CONCURRENCY (default 2).
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts
COPY . .
ENV NODE_ENV=production
CMD ["npx", "tsx", "worker/data-worker/main.ts"]
