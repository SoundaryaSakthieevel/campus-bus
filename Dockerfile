FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

# The app has no npm dependencies, so there is nothing to install.
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY data ./data
COPY public ./public

# Fails the image build if the code or route data is invalid.
RUN npm run build && chown -R node:node /app

# Shown on the site footer / /api/health so a deploy can be verified.
ARG GIT_COMMIT=dev
ENV GIT_COMMIT=$GIT_COMMIT

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" || exit 1

# ADMIN_PASSWORD must be supplied at run time (the server refuses to start in production without it).
CMD ["node", "server.js"]
