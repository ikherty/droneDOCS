FROM node:26-slim

# Node 26 images ship without Yarn
RUN npm install --global yarn@1.22.22

WORKDIR /code/droneDOCS
RUN chown node:node /code/droneDOCS
USER node

COPY --chown=node:node package.json yarn.lock ./
RUN yarn install --frozen-lockfile && yarn cache clean

# Default VitePress port
EXPOSE 5173

CMD ["yarn", "dev"]
