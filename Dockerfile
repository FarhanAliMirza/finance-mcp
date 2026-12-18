FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY .agents/skills/finance-ledger/SKILL.md ./.agents/skills/finance-ledger/SKILL.md
USER node
EXPOSE 8080
CMD ["node", "src/hosted/start.js"]
