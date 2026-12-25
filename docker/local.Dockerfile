FROM node:26-slim

# VitePress runs git for "last updated" dates; Node 26 images ship without Corepack, so install pnpm directly
RUN apt-get update \
    && apt-get install --yes --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@12.30.1

WORKDIR /code/droneDOCS
RUN chown node:node /code/droneDOCS
USER node

COPY --chown=node:node package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Default VitePress port
EXPOSE 5173

CMD ["pnpm", "dev"]
