# The layout image: what Docling runs in, for PDF to Excel (FR-203). OI-04.
#
# A second image beside docker/engines, because Docling is Python, PyTorch and 330 MB of
# model weights — about four times the engines image — and only the layout jobs need it.
# It is started the same way, one container per program start through `ContainerLauncher`:
# no network, not root, read-only root filesystem, the job's workspace the only writable
# path. `ENGINE_LAYOUT_IMAGE` names it in a deployment, with its own CPU allowance
# (`ENGINE_LAYOUT_CPU_MILLIS`): table recognition takes about 10 s a page on one core and
# 5.6 s on two, and a job has 120 s (FR-223). CI builds it as `misterpdf-layout:test`.
#
#   /usr/local/bin/misterpdf-layout   layout.py here, over Docling (MIT)
#
# Models, fetched at build time and never at run time (the container has no network):
#   docling-layout-heron   page layout                  Apache-2.0
#   docling-models         TableFormer, table structure CDLA-Permissive-2.0
# Not the code and formula model (611 MB, unused), the picture classifier or any OCR model:
# the pipeline refuses scans before Docling sees them.
#
# Licence position (CON-03, LIC-04). Started as a separate program, never linked into the
# product. Every Python package is pinned in requirements.txt and was reviewed in OI-04;
# licences.py refuses a copyleft declaration at build time, and the last step refuses the
# AGPL engines by name, as the engines image does.
#
# Nothing here is a tunable: limits come from configuration, at `docker run` time.

FROM python:3.12.16-slim-trixie

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

COPY requirements.txt licences.py /tmp/build/
RUN pip install --no-deps --extra-index-url https://download.pytorch.org/whl/cpu -r /tmp/build/requirements.txt \
 && python -I /tmp/build/licences.py \
 && rm -rf /tmp/build

RUN docling-tools models download --output-dir /models/docling layout tableformer \
 && chmod -R a+rX /models

# From here on nothing is fetched: the models are in the image, and a job has no network.
ENV HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1 \
    DOCLING_ARTIFACTS_PATH=/models/docling

COPY --chmod=0755 layout.py /usr/local/bin/misterpdf-layout

RUN if dpkg-query --show --showformat='${Package}\n' | grep -E '^(ghostscript|libgs[0-9]*|mupdf.*|libmupdf.*|fonts-urw-base35)$'; then \
      echo 'an AGPL engine was installed (CLAUDE.md, licence rules)' >&2; exit 1; \
    fi

# Never root. The launcher passes the server's own uid at run time, and `nobody` when the
# server is root; this is only the default for a container started by hand.
USER 65534:65534
