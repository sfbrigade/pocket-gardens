# syntax=docker/dockerfile:1

FROM node:24.14.1-trixie-slim AS base

ENV APP_HOME=/opt/node/app
ENV PATH="$APP_HOME/node_modules/.bin:$PATH"

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates && \
    rm -rf /var/lib/apt/lists/* && \
    echo 'export PATH="./node_modules/.bin:$PATH"' >> /root/.bashrc

WORKDIR $APP_HOME

FROM base AS builder

COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/

RUN --mount=type=cache,target=/root/.npm npm ci

COPY client/ client/
COPY server/prisma/ server/prisma/
COPY server/prisma.config.js server/config.js server/tsconfig.json server/

RUN npm run build -w client && \
    DATABASE_URL=placeholder npm run prisma:generate -w server

FROM base AS runtime

# Retain psql for ad-hoc admin database access without pulling curl into the image.
RUN install -d /usr/share/postgresql-common/pgdg && \
    node -e 'fetch("https://www.postgresql.org/media/keys/ACCC4CF8.asc").then(r => { if (!r.ok) throw new Error(r.status); return r.text(); }).then(t => require("node:fs").writeFileSync("/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc", t))' && \
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt trixie-pgdg main" > /etc/apt/sources.list.d/pgdg.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends postgresql-client-18 && \
    rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/

RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev && \
    rm -rf /root/.cache /tmp/*

COPY app.json Procfile ./
COPY --from=builder $APP_HOME/client/dist ./client/dist

COPY server/app.js server/auth.js server/config.js server/prisma.config.js ./server/
COPY server/bin ./server/bin
COPY server/emails ./server/emails
COPY server/lib ./server/lib
COPY server/models ./server/models
COPY server/plugins ./server/plugins
COPY server/routes ./server/routes
COPY server/prisma/client.js server/prisma/schema.prisma ./server/prisma/
COPY server/prisma/migrations ./server/prisma/migrations
COPY --from=builder $APP_HOME/server/prisma/generated ./server/prisma/generated

CMD ["./node_modules/.bin/pm2-runtime", "npm", "--", "start", "-w", "server"]
