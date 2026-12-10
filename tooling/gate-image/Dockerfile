# syntax=docker/dockerfile:1
# Pinned gate image (M3-04). Every version is a build arg here; nothing else pins them.
ARG NODE_VERSION=26.13.1
ARG NODE_DIGEST=sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
FROM node:${NODE_VERSION}-bookworm-slim@${NODE_DIGEST}

ARG PNPM_VERSION=10.30.1
ARG SEMGREP_VERSION=1.189.0
ARG APT_SNAPSHOT=20261201T000000Z

ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 PATH=/opt/semgrep/bin:$PATH

RUN sed -i "s|http://deb.debian.org/debian$|http://snapshot.debian.org/archive/debian/${APT_SNAPSHOT}|; s|http://deb.debian.org/debian-security$|http://snapshot.debian.org/archive/debian-security/${APT_SNAPSHOT}|" /etc/apt/sources.list.d/debian.sources \
 && sed -i '/^Suites:/s/ bookworm-updates//' /etc/apt/sources.list.d/debian.sources \
 && apt-get -o Acquire::Check-Valid-Until=false update \
 && apt-get install -y --no-install-recommends git ca-certificates python3 python3-venv \
 && python3 -m venv /opt/semgrep \
 && /opt/semgrep/bin/pip install "semgrep==${SEMGREP_VERSION}" \
 && npm install -g "pnpm@${PNPM_VERSION}" \
 && apt-get clean && rm -rf /var/lib/apt/lists/* /root/.cache

# Browsers are left out until drive needs them:
# RUN pnpm dlx playwright@<pinned> install --with-deps chromium

WORKDIR /work
