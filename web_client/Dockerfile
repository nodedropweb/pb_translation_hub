# Stage 1: SvelteKit-SPA bauen (statische Dateien)
FROM node:22.23.5-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: per nginx ausliefern (+ API-Proxy). Das Abbild läuft ohne Root-Rechte.
FROM nginxinc/nginx-unprivileged:1.31-alpine
COPY --from=build /app/build /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY security-headers.conf /etc/nginx/snippets/security-headers.conf

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
