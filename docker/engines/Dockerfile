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
#   /usr/bin/soffice     MPL-2.0      office conversion    (LibreOffice 26.8 in trixie)
#   /usr/bin/tesseract   Apache-2.0   OCR                  (Tesseract 5.5 in trixie)
#   /usr/bin/chromium    BSD-3-Clause HTML rendering
#   /usr/local/bin/misterpdf-pages     rasterising, with PDFium (BSD-3-Clause) through
#                                      pypdfium2 (Apache-2.0 / BSD-3-Clause): pages.py here.
#                                      Draws the scans qpdf cannot decode (fax, JBIG2,
#                                      JPEG 2000), so OCR PDF can read them (FR-208)
#
# Fonts, because a converter draws a document in the fonts the host has and substitutes the
# rest silently (OI-04, finding 3). With only DejaVu, every Calibri, Arial or Times document
# was drawn in a wider face, and text overflowed and clipped. The first three are
# metric-compatible: the same advance widths as the font they stand in for, so a line
# breaks where its author saw it break.
#   fonts-crosextra-carlito   OFL-1.1      for Calibri
#   fonts-crosextra-caladea   Apache-2.0   for Cambria
#   fonts-liberation          OFL-1.1      for Arial, Times New Roman and Courier New
#   fonts-noto-core           OFL-1.1      Noto, including Noto Nastaliq Urdu, which fonts.conf
#                                          makes the face Urdu falls back to: the style its
#                                          readers expect. Also covers scripts DejaVu lacks.
# Not fonts-urw-base35: Debian ships it under AGPL-3.0 with a font exception, which is
# refused below with the engines it came from.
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
      fonts-crosextra-carlito \
      fonts-crosextra-caladea \
      fonts-liberation \
      fonts-noto-core \
      python3 \
      python3-pip \
 && pip install --break-system-packages --no-cache-dir --only-binary=:all: --no-deps pypdfium2==5.16.1 \
 && apt-get purge --yes --auto-remove python3-pip \
 && rm -rf /var/lib/apt/lists/*

COPY --chmod=0755 pages.py /usr/local/bin/misterpdf-pages

# Urdu falls back to Noto Nastaliq Urdu rather than to the first face covering Arabic script.
COPY fonts.conf /etc/fonts/local.conf

# The excluded engines, refused by name: an image that acquired one through a dependency
# would be shipping AGPL code, which is the outcome the licence gate exists to prevent.
# The URW base 35 fonts are Ghostscript's and carry its licence, so they are refused too.
RUN if dpkg-query --show --showformat='${Package}\n' | grep -E '^(ghostscript|libgs[0-9]*|mupdf.*|libmupdf.*|fonts-urw-base35)$'; then \
      echo 'an AGPL engine was installed (CLAUDE.md, licence rules)' >&2; exit 1; \
    fi

# Never root. The launcher passes the server's own uid at run time, and `nobody` when the
# server is root; this is only the default for a container started by hand.
USER 65534:65534
