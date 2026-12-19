# Runs the app on any server or container host. Rendering and background work need a long-running server.
FROM node:22-slim
# The slim image has no fonts, so text in branded images and videos would not appear without these.
RUN apt-get update && apt-get install -y --no-install-recommends fontconfig fonts-dejavu-core fonts-noto-core ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production
# Keep this folder on a persistent volume. It holds uploads and, without DATABASE_URL, the database.
VOLUME /app/data
EXPOSE 3000
CMD ["npm", "start"]
