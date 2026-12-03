# syntax=docker/dockerfile:1
# A served Journey Studio: people sign in, look at the journeys and screens, and comment. Nothing is run in it.
#
# The project comes in as a second build context, written by `journey-studio bundle`:
#
#   npx journey-studio bundle --out .studio-bundle
#   docker buildx build -f node_modules/journey-studio/Dockerfile \
#     --build-context bundle=.studio-bundle -t my-studio node_modules/journey-studio
#
# Run it with a folder that is kept for people and threads mounted at /var/lib/journey-studio, then add the first
# person:  docker exec <container> journey-studio people add "Your name"

FROM node:22-bookworm-slim AS build
WORKDIR /pkg
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY ui ./ui
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    PLAYWRIGHT_BROWSERS_PATH=/opt/browsers \
    JOURNEY_BROWSER_CHANNEL=chromium-headless-shell \
    JOURNEY_STUDIO_STATE=/var/lib/journey-studio
WORKDIR /opt/journey-studio
COPY package.json package-lock.json ./
# The browser is only here to draw a comment's mark onto its picture for a GitHub issue; `gh` sends the issue.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && PW="$(node -p "require('./package-lock.json').packages['node_modules/playwright-core'].version")" \
 && mkdir -p node_modules/playwright-core \
 && tar -xzf "$(npm pack --silent "playwright-core@$PW")" --strip-components=1 -C node_modules/playwright-core \
 && rm -f playwright-core-*.tgz \
 && apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates gh fonts-dejavu-core \
 && node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm \
 && ln -s /opt/journey-studio/bin/journey-studio.mjs /usr/local/bin/journey-studio
COPY bin ./bin
COPY src ./src
COPY --from=build /pkg/dist ./dist
COPY --from=bundle --chown=node:node . /studio
# The project's config may import "journey-studio"; it is found here.
RUN mkdir -p /studio/node_modules /var/lib/journey-studio \
 && ln -s /opt/journey-studio /studio/node_modules/journey-studio \
 && chown node:node /studio /var/lib/journey-studio
USER node
WORKDIR /studio
EXPOSE 4777
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD node -e "fetch('http://127.0.0.1:4777/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["journey-studio", "serve", "--host", "0.0.0.0", "--port", "4777", "--no-open"]
