#!/usr/bin/python3 -I
"""Draw PDF pages as pictures with PDFium — the engines image's rasteriser (FR-208).

Started only by the `PdfiumRasterizer` adapter in packages/engines, inside a job container
with no network (FR-227). It reads and writes only the working directory it is started in:

    misterpdf-pages --version
    misterpdf-pages <document.pdf> <request.json>

The request names the pages and the resolution to draw each at:

    {"pages": [{"page": 3, "dpi": 300}], "maxBytes": 250000000}

Each page is drawn upright in its own space (its /Rotate set aside, because a text layer is
laid over the picture, which sits in that space), in 8-bit grey, with no annotations or form
widgets, and written as raw rows to `page-<n>.grey`. `result.json` lists each page's size in
pixels. A page whose picture would need more than `maxBytes` is not drawn at all.

Exit status, which the adapter reads and nothing else:
    0  drawn
    2  the document cannot be opened: damaged, or not a PDF
    3  the document needs a password
    4  a page would be larger than maxBytes
    5  the request names a page the document does not have
Nothing about the document is printed, on any stream.
"""

import json
import sys

import pypdfium2 as pdfium
import pypdfium2.raw as raw

POINTS_PER_INCH = 72


def main(argv):
    if argv[1:] == ["--version"]:
        # The wrapper's version first: its interface is what this program is written against.
        print(f"pypdfium2 {pdfium.PYPDFIUM_INFO} (pdfium {pdfium.PDFIUM_INFO.build})")
        return 0
    if len(argv) != 3:
        return 64
    with open(argv[2], encoding="utf-8") as handle:
        request = json.load(handle)
    try:
        document = pdfium.PdfDocument(argv[1])
    except pdfium.PdfiumError as error:
        # The wrapper reports PDFium's FPDF_ERR_PASSWORD in its message and nowhere else.
        return 3 if "password" in str(error).lower() else 2
    results = []
    with document:
        count = len(document)
        for entry in request["pages"]:
            number, dpi = int(entry["page"]), float(entry["dpi"])
            if not 1 <= number <= count:
                return 5
            page = document[number - 1]
            page.set_rotation(0)
            width, height = page.get_size()
            scale = dpi / POINTS_PER_INCH
            # Rounded, not rounded up: a page 201.6 points tall at 300 dpi is 840 pixels, and
            # floating point puts it a hair above.
            wide, high = max(1, round(width * scale)), max(1, round(height * scale))
            if wide * high > int(request["maxBytes"]):
                return 4
            bitmap = pdfium.PdfBitmap.new_native(wide, high, raw.FPDFBitmap_Gray)
            bitmap.fill_rect((255, 255, 255, 255), 0, 0, wide, high)
            # No flags: annotations and form widgets are not drawn; they are not part of a scan.
            raw.FPDF_RenderPageBitmap(bitmap.raw, page.raw, 0, 0, wide, high, 0, 0)
            view, stride = memoryview(bitmap.buffer), bitmap.stride
            with open(f"page-{number}.grey", "wb") as out:
                for row in range(high):
                    out.write(view[row * stride : row * stride + wide])
            results.append({"page": number, "width": wide, "height": high})
    with open("result.json", "w", encoding="utf-8") as handle:
        json.dump({"pages": results}, handle)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
