ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG SCRATCH_MODULE=src/service.ts
USER root
ADD --checksum=sha256:5aa226b6975d09f491fb018a75241e86ec68168ca73bb5b5f2d75d83d38a6622 https://github.com/lokito-ltd/katatay-alpha/releases/download/v0.3.0/katatay-0.3.0.tgz /tmp/katatay.tgz
RUN echo '5aa226b6975d09f491fb018a75241e86ec68168ca73bb5b5f2d75d83d38a6622  /tmp/katatay.tgz' | sha256sum -c - \
    && npm install -g /tmp/katatay.tgz \
    && test "$(ktty version)" = "$(printf 'Katatay 0.3.0\nSchema 1')"
COPY package*.json ./
RUN npm ci \
    && chmod -R a+rwX /product/node_modules
WORKDIR /opt/governance
COPY seed/ ./
COPY katatay/vitest.katatay.mts katatay/tsconfig.json ./
COPY katatay/answers.json /opt/answers.json
RUN git init -qb main \
    && printf '\n/node_modules\ncoverage/\nreports/\n.stryker-tmp/\n' >> .gitignore \
    && ln -s /product/node_modules node_modules \
    && git add -A \
    && git -c user.name=Benchmark -c user.email=benchmark@localhost commit -qm Seed \
    && node "$(ktty path)/src/workflow/cli/init.mjs" --agent 'claude=ktty agent claude defaults' --answers /opt/answers.json --scratch-module "$SCRATCH_MODULE" \
    && git add -A \
    && mkdir /opt/overlay \
    && git checkout-index --all --prefix=/opt/overlay/
# Let the participant UID create its own Vite caches on the dependency volume.
RUN rm -rf /product/node_modules/.vite /product/node_modules/.vite-temp
WORKDIR /product
USER node
