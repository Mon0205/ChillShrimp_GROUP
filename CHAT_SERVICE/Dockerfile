FROM node:22-alpine
WORKDIR /app
COPY server.js system-prompt.js ./
COPY tools/ ./tools/
USER node
EXPOSE 8002
CMD ["node", "--experimental-default-type=module", "server.js"]
