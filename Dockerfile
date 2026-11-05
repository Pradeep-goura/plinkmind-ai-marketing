# Runs the app on any server or container host. Rendering and background work need a long-running server.
FROM node:22-slim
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
