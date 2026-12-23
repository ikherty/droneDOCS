FROM node:26-slim

# VitePress runs git for "last updated" dates; Node 26 images ship without Yarn
RUN apt-get update \
    && apt-get install --yes --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global yarn@1.22.22

WORKDIR /code/droneDOCS
RUN chown node:node /code/droneDOCS
USER node

COPY --chown=node:node package.json yarn.lock ./
RUN yarn install --frozen-lockfile && yarn cache clean

# Default VitePress port
EXPOSE 5173

CMD ["yarn", "dev"]
