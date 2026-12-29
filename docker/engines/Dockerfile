# The engines image: what every server engine program runs in (FR-227, SEC-02).
#
# One container per program start, from this image, through `ContainerLauncher` in
# packages/engines: no network, not root, read-only root filesystem, the job's workspace
# the only writable path, cgroup memory, CPU and process limits. `API_SANDBOX_IMAGE` names
# it in a deployment; CI builds it as `misterpdf-engines:test` and runs the real-adapter
# suites inside it.
#
# Programs live at the paths the adapters are configured with:
#   /usr/bin/qpdf        Apache-2.0   PDF structure        (qpdf 12.2 in trixie)
#   /usr/bin/soffice     MPL-2.0      office conversion    (LibreOffice 25.2 in trixie)
#   /usr/bin/tesseract   Apache-2.0   OCR                  (Tesseract 5.5 in trixie)
#   /usr/bin/chromium    BSD-3-Clause HTML rendering
#
# Licence position (CON-03, LIC-04). The engines above are each started as a separate
# program, never linked into the product. Ghostscript and MuPDF are AGPL-3.0 and excluded
# until SRS OI-01 is closed; the last step fails the build if anything installed either.
#
# Nothing here is a tunable: limits come from configuration, at `docker run` time.

# Trixie, not bookworm: bookworm's qpdf is 11.3, older than the adapter's 11.7 floor.
FROM debian:trixie-slim

RUN apt-get update \
 && apt-get install --yes --no-install-recommends \
      qpdf \
      tesseract-ocr \
      tesseract-ocr-eng \
      tesseract-ocr-urd \
      libreoffice-writer-nogui \
      libreoffice-calc-nogui \
      libreoffice-impress-nogui \
      libreoffice-draw-nogui \
      chromium \
      fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

# The excluded engines, refused by name: an image that acquired one through a dependency
# would be shipping AGPL code, which is the outcome the licence gate exists to prevent.
RUN if dpkg-query --show --showformat='${Package}\n' | grep -E '^(ghostscript|libgs[0-9]*|mupdf.*|libmupdf.*)$'; then \
      echo 'an AGPL engine was installed (CLAUDE.md, licence rules)' >&2; exit 1; \
    fi

# Never root. The launcher passes the server's own uid at run time, and `nobody` when the
# server is root; this is only the default for a container started by hand.
USER 65534:65534
