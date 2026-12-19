# Built by the Home Assistant Supervisor when the app is installed.
FROM ghcr.io/home-assistant/base:latest
RUN apk add --no-cache nodejs npm
WORKDIR /hub
COPY app/package.json app/package-lock.json* app/
RUN cd app && npm install --omit=dev --no-audit --no-fund
COPY app app
COPY src src
ENV PORT=8787 INGRESS_PORT=8099 \
    FAMILY_FILE=/data/family.json RECIPE_FILE=/data/recipes.json PAIRING_FILE=/data/pairing.json \
    SETTINGS_FILE=/data/settings.json SECRETS_FILE=/data/secrets.json \
    NODE_OPTIONS=--dns-result-order=ipv4first
LABEL io.hass.type="app" io.hass.version="1.0.5" io.hass.arch="aarch64|amd64"
# s6-overlay in the base image clears the environment; with-contenv brings back SUPERVISOR_TOKEN and the ENV above.
CMD ["/usr/bin/with-contenv", "node", "app/server.mjs"]
