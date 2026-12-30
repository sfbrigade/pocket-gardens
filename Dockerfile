# syntax=docker/dockerfile:1

FROM node:26.15.1-trixie-slim AS base

ENV APP_HOME=/opt/node/app
ENV PATH="$APP_HOME/node_modules/.bin:$PATH"

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    echo 'export PATH="./node_modules/.bin:$PATH"' >> /root/.bashrc

# Retain psql for ad-hoc admin database access without pulling curl into the image.
ADD --chmod=0644 https://www.postgresql.org/media/keys/ACCC4CF8.asc /usr/share/keyrings/postgresql.asc
RUN echo "deb [signed-by=/usr/share/keyrings/postgresql.asc] https://apt.postgresql.org/pub/repos/apt trixie-pgdg main" > /etc/apt/sources.list.d/pgdg.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends postgresql-client-18 && \
    rm -rf /var/lib/apt/lists/*

WORKDIR $APP_HOME

FROM base AS builder

COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/

RUN --mount=type=cache,target=/root/.npm npm ci

COPY client/ client/
COPY server/emails/ server/emails/
COPY server/prisma/ server/prisma/
COPY server/prisma.config.js server/config.js server/tsconfig.json server/

RUN npm run build -w client && \
    DATABASE_URL=placeholder npm run prisma:generate -w server

FROM base AS runtime

COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/

RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev && \
    rm -rf /root/.cache /tmp/*

COPY app.json Procfile ./
COPY --from=builder $APP_HOME/client/dist ./client/dist
COPY --exclude=tsconfig.json server/ ./server/
COPY --from=builder $APP_HOME/server/dist ./server/dist

CMD ["./node_modules/.bin/pm2-runtime", "npm", "--", "start", "-w", "server"]
