#!/usr/local/bin/python3 -I
"""Read a PDF's layout with Docling — the layout image's program (FR-201, FR-203).

Started only by the `DoclingLayoutEngine` adapter in packages/engines, inside a job
container with no network (FR-227). It reads and writes only the working directory it is
started in:

    misterpdf-layout --version
    misterpdf-layout <document.pdf> <request.json>

The request says what to read and within what:

    {"operation": "tables", "maxPages": 20, "threads": 2}

`reflow` writes the document as HTML to `result.html`: headings, paragraphs, lists and
tables in reading order, pictures embedded, for PDF to Word to import (FR-201). Page furniture
is kept unless it is a page number or repeats across pages (see `keep_furniture`).

`tables` writes every table Docling finds to `result.json`, in reading order, as the cells
it recognised, with their spans and whether each is a header:

    {"tables": [{"page": 1, "rows": 3, "columns": 2,
                 "cells": [{"row": 0, "column": 0, "rowSpan": 1, "columnSpan": 2,
                            "text": "...", "header": true}]}]}

Settings the OI-04 evaluation found are required, not tuning:
  - TableFormer in ACCURATE mode. FAST merged adjacent rows into one, putting figures from two
    rows in a single cell.
  - One page in flight at a time. Docling's default queues up to a hundred pages ahead of the
    models, and a 36-page scan was killed at 2 GB that way.
  - No OCR. A scan has no text for Docling to read, and the pipeline refuses scans before they
    get here; OCR PDF (FR-208) is the way to give one text.

The page count is checked before any model is loaded, so a document over `maxPages` is
refused in a second rather than killed at the deadline.

Exit status, which the adapter reads and nothing else:
    0  read
    2  the document cannot be opened: damaged, or not a PDF
    3  the document needs a password
    6  the document has more pages than maxPages
Nothing about the document is printed, on any stream.
"""

import json
import logging
import os
import re
import sys
from html import escape

MODELS = "/models/docling"


def page_count(path):
    """The document's page count, or the exit status that refuses it."""
    import pypdfium2 as pdfium

    try:
        document = pdfium.PdfDocument(path)
    except pdfium.PdfiumError as error:
        # The wrapper reports PDFium's FPDF_ERR_PASSWORD in its message and nowhere else.
        return None, 3 if "password" in str(error).lower() else 2
    with document:
        return len(document), 0


PICTURE_SCALE = 1.5  # A picture is cropped from the page drawn at 108 dpi: legible, and OI-04's memory held.


def converter(threads, pictures):
    from docling.datamodel.accelerator_options import AcceleratorOptions
    from docling.datamodel.base_models import InputFormat
    from docling.datamodel.pipeline_options import PdfPipelineOptions, TableFormerMode
    from docling.datamodel.settings import settings
    from docling.document_converter import DocumentConverter, PdfFormatOption

    settings.perf.page_batch_size = 1
    options = PdfPipelineOptions(artifacts_path=MODELS)
    options.accelerator_options = AcceleratorOptions(num_threads=threads, device="cpu")
    options.do_ocr = False
    options.do_table_structure = True
    options.table_structure_options.mode = TableFormerMode.ACCURATE
    options.table_structure_options.do_cell_matching = True
    options.generate_page_images = False
    options.generate_picture_images = pictures
    options.images_scale = PICTURE_SCALE
    options.queue_max_size = 2
    options.ocr_batch_size = options.layout_batch_size = options.table_batch_size = 1
    return DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})


def tables(document):
    from docling_core.types.doc import TableItem

    found = []
    for item, _level in document.iterate_items():
        if not isinstance(item, TableItem):
            continue
        data = item.data
        cells = [
            {
                "row": cell.start_row_offset_idx,
                "column": cell.start_col_offset_idx,
                "rowSpan": max(1, cell.end_row_offset_idx - cell.start_row_offset_idx),
                "columnSpan": max(1, cell.end_col_offset_idx - cell.start_col_offset_idx),
                "text": cell.text,
                "header": bool(cell.column_header),
            }
            for cell in data.table_cells
        ]
        page = item.prov[0].page_no if item.prov else 0
        found.append({"page": page, "rows": data.num_rows, "columns": data.num_cols, "cells": cells})
    return {"tables": found}


DOCUMENT_STYLE = (
    "<style>"
    # One family, not a list: the importer takes a CSS list as a single font's name.
    "body { font-family: Calibri; font-size: 11pt; }"
    "h1, h2, h3, h4, h5, h6 { font-family: Calibri; }"
    "table { border-collapse: collapse; }"
    "th, td { border: 1px solid #000000; padding: 2pt 4pt; vertical-align: top; }"
    "th { font-weight: bold; }"
    "</style>"
)

# A line that is only a page number: "7", "Page 7", "7 of 12", "Page 7 / 12".
PAGE_NUMBER = re.compile(r"^(page\s*)?\d+(\s*(of|/)\s*\d+)?$", re.IGNORECASE)
# A page number at either end of a running line: "Annual report 7", "7 | Annual report".
EDGE_NUMBER = re.compile(r"^(page\s*)?\d+(\s*(of|/)\s*\d+)?\s*[|\u00b7-]?\s*|\s*[|\u00b7-]?\s*(page\s*)?\d+(\s*(of|/)\s*\d+)?$", re.IGNORECASE)


def keep_furniture(document):
    """Move page furniture into the body unless it is what furniture really is.

    Docling puts what it reads as a running header or footer in a furniture layer that
    exports leave out, which is right for page numbers and a title repeated on every page, and
    wrong for anything it misreads: OI-04's CV lost its last two lines, the skills, that way.
    So furniture is kept where it stands in the reading order, unless its text is a page
    number, or appears on more than one page, which is what a running header or footer does.
    """
    from docling_core.types.doc import ContentLayer, TextItem

    items = [
        item
        for item, _level in document.iterate_items(included_content_layers={ContentLayer.FURNITURE}, with_groups=False)
        if isinstance(item, TextItem) and item.content_layer == ContentLayer.FURNITURE
    ]
    pages = {}
    for item in items:
        pages.setdefault(running_text(item.text), set()).update(p.page_no for p in item.prov)
    for item in items:
        text = " ".join(item.text.split()).lower()
        if text and not PAGE_NUMBER.match(text) and len(pages[running_text(item.text)]) < 2:
            item.content_layer = ContentLayer.BODY


def running_text(text):
    """A furniture line as it repeats: without the page number a footer often carries with it."""
    return EDGE_NUMBER.sub("", " ".join(text.split()).lower())


def picture_text(document, path):
    """The text layer's words inside each picture, in reading order, one string per picture.

    Docling keeps a picture's pixels and drops any text it covers, and it sometimes reads text
    as a picture: a heading alone at the top of a page, in the suite's documents. Reading the
    text layer inside the picture's box recovers those words, which would otherwise vanish.
    """
    import pypdfium2 as pdfium
    from docling_core.types.doc import PictureItem

    pdf = pdfium.PdfDocument(path)
    found = []
    try:
        for item, _level in document.iterate_items(with_groups=False):
            if not isinstance(item, PictureItem):
                continue
            words = []
            for prov in item.prov:
                page = pdf[prov.page_no - 1]
                box = prov.bbox.to_bottom_left_origin(page.get_height())
                words.append(" ".join(page.get_textpage().get_text_bounded(box.l, box.b, box.r, box.t).split()))
            found.append(" ".join(w for w in words if w))
    finally:
        pdf.close()
    return found


def with_picture_text(html, texts):
    """The HTML with each picture's recovered text as a paragraph after it."""
    if not any(texts):
        return html
    figures = list(re.finditer(r"</figure>", html, flags=re.IGNORECASE))
    paragraph = lambda text: f"<p>{escape(text)}</p>" if text else ""
    if len(figures) != len(texts):
        # Not the pictures counted: keep every word rather than guess which picture it was in.
        return re.sub(r"</body>", "".join(paragraph(t) for t in texts) + "</body>", html, count=1, flags=re.IGNORECASE)
    pieces, last = [], 0
    for figure, text in zip(figures, texts):
        pieces.append(html[last : figure.end()])
        pieces.append(paragraph(text))
        last = figure.end()
    pieces.append(html[last:])
    return "".join(pieces)


def reflow(document, path):
    """The document as HTML: headings, paragraphs, lists, tables, and pictures embedded."""
    from docling_core.types.doc import ImageRefMode

    keep_furniture(document)
    html = document.export_to_html(image_mode=ImageRefMode.EMBEDDED)
    html = with_picture_text(html, picture_text(document, path))
    # What the HTML says about its maker and its name, which a word processor would carry
    # into the document it imports this as.
    html = re.sub(r"<meta\s+name=[\"']generator[\"'][^>]*>", "", html, flags=re.IGNORECASE)
    html = re.sub(r"<title>.*?</title>", "<title></title>", html, flags=re.IGNORECASE | re.DOTALL)
    # Docling styles its HTML as a web page: a grey background, a shadowed column 800 pixels
    # wide. A word processor imports that as the document's own look, so it is replaced with a
    # document's: body text in Calibri (Carlito, its metric twin, in the engines image), ruled
    # tables, nothing else.
    html = re.sub(r"<style>.*?</style>", DOCUMENT_STYLE, html, count=1, flags=re.IGNORECASE | re.DOTALL)
    # Every picture is embedded; a source that is not would be something the importer fetches.
    html = re.sub(r"<img\b(?![^>]*\ssrc=[\"']data:image/)[^>]*>", "", html, flags=re.IGNORECASE)
    return html


def main(argv):
    if argv[1:] == ["--version"]:
        from importlib.metadata import version

        # Docling's version first: its interface is what this program is written against.
        print(f"docling {version('docling')} (docling-core {version('docling-core')})")
        return 0
    if len(argv) != 3:
        return 64
    with open(argv[2], encoding="utf-8") as handle:
        request = json.load(handle)
    operation = request.get("operation")
    if operation not in ("tables", "reflow"):
        return 64
    threads = max(1, int(request["threads"]))
    # Before torch is imported: its thread pools are sized once, from this.
    os.environ["OMP_NUM_THREADS"] = str(threads)
    # Quiet: progress bars and warnings say nothing the adapter reads, and a warning can quote
    # the document.
    os.environ["TQDM_DISABLE"] = "1"
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    os.environ["TRANSFORMERS_VERBOSITY"] = "error"
    os.environ["TRANSFORMERS_NO_ADVISORY_WARNINGS"] = "1"
    logging.disable(logging.CRITICAL)

    pages, refusal = page_count(argv[1])
    if pages is None:
        return refusal
    if pages > int(request["maxPages"]):
        return 6

    from docling.datamodel.base_models import ConversionStatus

    result = converter(threads, pictures=operation == "reflow").convert(argv[1], raises_on_error=False)
    if result.status not in (ConversionStatus.SUCCESS, ConversionStatus.PARTIAL_SUCCESS):
        return 1
    if operation == "reflow":
        with open("result.html", "w", encoding="utf-8") as handle:
            handle.write(reflow(result.document, argv[1]))
        return 0
    with open("result.json", "w", encoding="utf-8") as handle:
        json.dump(tables(result.document), handle)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
