#!/usr/local/bin/python3 -I
"""Read a PDF's layout with Docling — the layout image's program (FR-203).

Started only by the `DoclingLayoutEngine` adapter in packages/engines, inside a job
container with no network (FR-227). It reads and writes only the working directory it is
started in:

    misterpdf-layout --version
    misterpdf-layout <document.pdf> <request.json>

The request says what to read and within what:

    {"operation": "tables", "maxPages": 20, "threads": 2}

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
import sys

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


def converter(threads):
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
    options.generate_picture_images = False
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
    if request.get("operation") != "tables":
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

    result = converter(threads).convert(argv[1], raises_on_error=False)
    if result.status not in (ConversionStatus.SUCCESS, ConversionStatus.PARTIAL_SUCCESS):
        return 1
    with open("result.json", "w", encoding="utf-8") as handle:
        json.dump(tables(result.document), handle)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
