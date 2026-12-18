# Production image for Azure Government.
# Dependencies are installed here. The runtime host does not need the npm registry.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The lockfile still records Replit's package firewall. Rewrite it before npm ci.
RUN sed -i 's#http://package-firewall.replit.local/npm#https://registry.npmjs.org#g' package-lock.json \
 && npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN sed -i 's#http://package-firewall.replit.local/npm#https://registry.npmjs.org#g' package-lock.json \
 && npm ci --omit=dev \
 && npm cache clean --force
COPY --from=build /app/dist ./dist
# Excel workbooks are mounted or written by SFTP. Do not bake source screenshots into the image.
RUN mkdir -p attached_assets && chown -R node:node /app
USER node
ENV PORT=5000
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/health/live').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
