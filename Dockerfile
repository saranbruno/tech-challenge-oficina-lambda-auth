FROM node:22.22.2-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts

FROM dependencies AS test
RUN npm ci --ignore-scripts
COPY eslint.config.js ./
COPY src ./src
COPY test ./test
USER node
CMD ["npm", "run", "check"]

FROM public.ecr.aws/lambda/nodejs:22 AS runtime
COPY --from=dependencies /app/node_modules ${LAMBDA_TASK_ROOT}/node_modules
COPY package.json ${LAMBDA_TASK_ROOT}/
COPY src ${LAMBDA_TASK_ROOT}/src
CMD ["src/handler.handler"]
