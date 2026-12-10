# syntax=docker/dockerfile:1
# Pinned gate image (M3-04). Versions are build args here, except semgrep and its hashed deps (requirements.txt).
ARG NODE_VERSION=26.13.1
ARG NODE_DIGEST=sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
FROM node:${NODE_VERSION}-bookworm-slim@${NODE_DIGEST}

ARG PNPM_VERSION=10.30.1
ARG APT_SNAPSHOT=20261201T000000Z

ENV PYTHONDONTWRITEBYTECODE=1 PIP_NO_COMPILE=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PATH=/opt/semgrep/bin:$PATH

COPY requirements.txt /tmp/requirements.txt
RUN sed -i "s|http://deb.debian.org/debian$|http://snapshot.debian.org/archive/debian/${APT_SNAPSHOT}|; s|http://deb.debian.org/debian-security$|http://snapshot.debian.org/archive/debian-security/${APT_SNAPSHOT}|" /etc/apt/sources.list.d/debian.sources \
 && sed -i '/^Suites:/s/ bookworm-updates//' /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-venv \
 && python3 -m venv /opt/semgrep \
 && /opt/semgrep/bin/pip install --no-compile --require-hashes -r /tmp/requirements.txt \
 && NODE_DISABLE_COMPILE_CACHE=1 npm install -g "pnpm@${PNPM_VERSION}" \
 && apt-get clean && rm -rf /var/lib/apt/lists/* /root/.cache /root/.npm /tmp/node-compile-cache /tmp/requirements.txt \
    /var/log/apt /var/log/dpkg.log /var/log/alternatives.log /var/cache/ldconfig/aux-cache \
 && find /opt/semgrep -name __pycache__ -type d -prune -exec rm -rf {} +

# Browsers are left out until drive needs them:
# RUN pnpm dlx playwright@<pinned> install --with-deps chromium

WORKDIR /work
