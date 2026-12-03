# Corner Shop in Node. One file, built-in modules only.
FROM node:22-alpine
WORKDIR /app
COPY server.mjs .
# Inside a container the app listens on every interface; the published port decides who can reach it.
ENV HOST=0.0.0.0 PORT=4484 NODE_ENV=production
USER node
EXPOSE 4484
CMD ["node", "server.mjs"]
