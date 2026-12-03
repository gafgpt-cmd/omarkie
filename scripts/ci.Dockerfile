# Pre-baked CI image for Omarkie desktop shards and static/bench gates.
# Eliminates repeated apt-get (LibreOffice, Poppler, Xvfb), Playwright, Pandoc, and Semgrep setup on every PR push.
FROM mcr.microsoft.com/playwright:v1.64.0-noble@sha256:bc72a8df40831ded821e3cbc79c318c21b44d6e51dff9fd89ace7a8249c5b462

ENV DEBIAN_FRONTEND=noninteractive \
    OMARKIE_CI_BAKED=1 \
    SEMGREP_SEND_METRICS=off \
    SEMGREP_ENABLE_VERSION_CHECK=0

RUN apt-get update && apt-get install -y --no-install-recommends \
      libreoffice-writer \
      poppler-utils \
      xvfb \
      xauth \
      fuse3 \
      libfuse3-dev \
      gcc \
      pkg-config \
      python3-venv \
    && rm -rf /var/lib/apt/lists/*

COPY scripts/install-pandoc.sh /tmp/install-pandoc.sh
RUN --mount=type=secret,id=gh_token,required=true \
    GH_TOKEN="$(cat /run/secrets/gh_token)" bash /tmp/install-pandoc.sh && rm -f /tmp/install-pandoc.sh

RUN python3 -m venv /opt/semgrep \
    && /opt/semgrep/bin/pip install --no-cache-dir --disable-pip-version-check semgrep==1.187.0

ENV PATH="/opt/semgrep/bin:${PATH}"
