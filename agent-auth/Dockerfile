FROM node:24-alpine

WORKDIR /app

COPY package.json ./
COPY public ./public
COPY src ./src

RUN mkdir -p /app/data

ENV PORT=3000
EXPOSE 3000

CMD ["node", "src/server.mjs"]
