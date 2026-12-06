FROM node:22.23.5-alpine
WORKDIR /app

# git: scripts/import-agent-docs.js holt die Anwendungsfälle (Drupal-AI/agent-module-documentation) per sparse clone
RUN apk add --no-cache git

# Genau die Versionen aus package-lock.json
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Quellcode gehört root und ist für den Dienst nur lesbar; schreiben darf er nur in data und uploads.
COPY . .
RUN mkdir -p data uploads/avatars && chown -R node:node data uploads

ENV NODE_ENV=production
# The backend loads large Drupal metadata payloads and translation JSON in memory.
# Default Node heap limits are too low for this workload.
ENV NODE_OPTIONS="--max_old_space_size=1024"

USER node
EXPOSE 9901

# Single instance — sync state is in-memory. Docker startet den Dienst nach einem Absturz neu (restart: unless-stopped).
CMD ["node", "index.js"]
