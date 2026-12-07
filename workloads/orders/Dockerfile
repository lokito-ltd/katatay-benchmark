FROM node:26.12.0-bookworm@sha256:bfb78a64f53d36c691f27dceecc9d4e73b3526411e1cee6fdf8d981d06fb2eb7
RUN npm install -g @anthropic-ai/claude-code@2.1.316 && test "$(claude --version)" = "2.1.316 (Claude Code)"
WORKDIR /product
COPY seed/package*.json ./
RUN npm ci && chmod -R a+rwX /product/node_modules
USER node
