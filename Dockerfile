FROM node:22-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# The browser bundle contains these values, so they are needed when the image is built.
# They are public identifiers, not secrets. Changing one means building again.
ARG NEXT_PUBLIC_FIREBASE_API_KEY
ARG NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
ARG NEXT_PUBLIC_FIREBASE_PROJECT_ID
ARG NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
ARG NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
ARG NEXT_PUBLIC_FIREBASE_APP_ID
ARG NEXT_PUBLIC_FIREBASE_PORTFOLIO_ID
ARG VITE_GOOGLE_CLIENT_ID
ARG VITE_LOGO_DEV_PUBLISHABLE_KEY
RUN npm run build

FROM node:22-slim AS production
WORKDIR /app
ENV NODE_ENV=production PORT=6868 SQLITE_PATH=/data/nexus.db

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/dist ./dist
COPY --from=build /app/server.ts ./
COPY --from=build /app/src ./src

RUN mkdir /data && chown node:node /data
VOLUME /data

USER node
EXPOSE 6868

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

CMD ["node", "--import", "tsx", "server.ts"]
