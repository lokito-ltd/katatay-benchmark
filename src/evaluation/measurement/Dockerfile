FROM node:26.12.0-bookworm@sha256:bfb78a64f53d36c691f27dceecc9d4e73b3526411e1cee6fdf8d981d06fb2eb7
WORKDIR /opt/measurement
COPY package.json package-lock.json ./
RUN npm ci
COPY run.mjs ./
USER node
ENTRYPOINT ["node", "/opt/measurement/run.mjs"]
