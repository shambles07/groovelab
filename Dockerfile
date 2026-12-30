# Two stages: the first builds the page, the second only serves it. What you run holds
# no Node, no source code and no build tools.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Only the build needs to work here. Without scripts, no browser is downloaded for the tests
RUN npm ci --ignore-scripts
COPY scripts scripts
COPY src src
RUN npm run --silent build

FROM caddy:2-alpine
COPY docker/home.Caddyfile docker/public.Caddyfile /etc/caddy/
COPY docker/index.html /srv/help/index.html
COPY --from=build /app/dist /srv/humdrum
CMD ["caddy", "run", "--config", "/etc/caddy/home.Caddyfile", "--adapter", "caddyfile"]
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://localhost/ || exit 1
