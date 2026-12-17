# Image tout-en-un : application + données + tests + Playwright/Chromium.
# Build :  docker build -t carte-bayeux .
# Run   :  docker run -d -p 8090:8080 --name carte-bayeux carte-bayeux
# Tests :  docker exec carte-bayeux npm test
#          docker exec carte-bayeux npm run test:e2e
FROM node:22-bookworm

WORKDIR /app

# Dépendances npm (dont playwright) puis Chromium + bibliothèques système
COPY package.json package-lock.json ./
RUN npm ci
RUN npx playwright install --with-deps chromium

# Code de l'application (app, données, tests, scripts)
COPY . .

ENV PORT=8080
EXPOSE 8080

# Par défaut : sert la carte sur :8080.
# Les tests se lancent dans le conteneur via `docker exec` (voir commentaires ci-dessus).
CMD ["node", "server.js"]
