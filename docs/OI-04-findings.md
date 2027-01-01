# OI-04 — conversion output quality

## Findings

| Field | Value |
| --- | --- |
| Open issue | OI-04, validation of ASM-05 |
| Status | **Closed for the current engine: ASM-05 does not hold for PDF to Word.** Holds for PDF to PowerPoint. PDF to Excel and PDF to Word are built on Docling (see [Docling](#docling-fr-201-and-fr-203), [FR-203 as built](#fr-203-as-built) and [FR-201 as built](#fr-201-as-built)) |
| Date | 2027-01-02 |
| Owner | Engineering |
| Due | Before Phase 2 implementation |
| Decides | FR-201, FR-203, FR-205. FR-202, FR-204 and FR-206 are the other direction and are not in question here |

ASM-05 assumes that an open-source conversion engine produces PDF-to-Office output that
users accept. If it fails, the SRS says, "the highest-demand operation in the product is
served by a tool users reject". The only PDF-to-Office engine in the stack is LibreOffice
(SRS Appendix C). This file records what it produces from five real documents.

**In short:** LibreOffice's PDF to Word output looks roughly like the page, but it is not
an editable document. In every text document, all of the text lands in absolutely
positioned text boxes, usually one per line and often one per fragment of a line. The
output has no flowing paragraphs, no tables, no form fields, and a scan produces no text
at all. Someone who converts a CV to edit it gets about a hundred floating boxes. PDF to
PowerPoint is good, because a slide is already a page of positioned boxes. PDF to Excel
cannot be done with LibreOffice at all.

**Docling, evaluated afterwards, changes both answers.** For PDF to Excel it extracted
every figure of the H.4.1 report correctly: all 142 data rows, in the right rows and the
right order. For PDF to Word it produces a genuinely editable document: real paragraphs,
headings, lists and tables, with no text boxes. But it does not keep the page's look, and
on the CV it silently dropped the last two lines. It fits the 2 GB job only with tuned
settings, and table-heavy pages need two cores to fit the 120 s limit.

---

## Method

Each document was run through the production adapter, `LibreOfficeConverter`, using the
production `ContainerLauncher`: the `misterpdf-engines` image, LibreOffice 26.8.3.1, no
network, not root, a read-only root filesystem, 2 GB of memory and 2 CPUs. Nothing was
tuned for the test. The output is exactly what a job would hand a user, before the
provenance scrub.

Each output was then checked three ways:

1. **Structure.** `word/document.xml` (or `ppt/slides/*.xml`) was parsed to count text
   boxes, paragraphs, tables, images and form fields, and to find where the text sits.
   This does not depend on which program later opens the file, so it is the finding that
   decides the question.
2. **Text recall.** Words in the output were compared with words on the source pages
   (pdfium's text layer) as a multiset. This measures whether the text arrived, not
   whether it is usable.
3. **Appearance.** Each output was converted back to PDF through the same adapter and
   shown beside the source page. This was done twice: once in the production image, which
   has only DejaVu fonts, and once in a throwaway image that adds metric-compatible fonts
   (Carlito for Calibri, Caladea for Cambria, Liberation and URW base35). The second run
   separates what the conversion gets wrong from what font substitution gets wrong.
   LibreOffice renders its own output more kindly than Word would, so the appearance
   results are a best case.

### Corpus

All five are real documents from outside the project. None was produced by LibreOffice,
because a LibreOffice-made PDF would have an advantage coming back. None is committed:
two are third-party copyright. Each is pinned by hash so the run can be repeated.

| Role | Document | Source | Pages | Producer | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| CV with formatting | Sample higher-education résumé | [Northwestern Career Advancement](https://www.northwestern.edu/careers/majors-career-paths/industries/sample-higher-ed-resume.pdf) | 1 | Microsoft Word 2010 | `1a5893e707ec4c23e08caffcd212a91b69f7a377dac2ae71fdd4ed1c118ca46e` |
| CV, second sample | Sample résumé layout 10 | [ULM Career Development](https://www.ulm.edu/careerdevelopment/sampleresumelayout10.pdf) | 2 | Microsoft Word 2013 | `82335405cad6e3b3e62eae14a70d8d3af7e363e4ee659fdf59f639064c85433f` |
| Report with tables | Federal Reserve H.4.1, week ended 30 Dec 2026 | [federalreserve.gov](https://www.federalreserve.gov/releases/h41/current/h41.pdf) | 11 | Aspose.Words for .NET | `4018b8219bcf9ab7890a2f11da97541dde578520ce706b86248f614c96a26f4a` |
| Fillable form | IRS Form W-9 (Rev. March 2024) | [irs.gov](https://www.irs.gov/pub/irs-pdf/fw9.pdf) | 6 | Adobe Designer 6.5 (AcroForm with XFA) | `2d420cbb4123dcf1fb82595b2359cfbb5d81f00b9df9d359fcc7af361d093f53` |
| Scanned document | JFK Assassination Records, docid-32112987 | [archives.gov](https://www.archives.gov/files/research/jfk/releases/docid-32112987.pdf) | 36 | scanner, no text layer | `24d4cd9b78937e2a6ba9240a561867f658ba4cb62ec16c54cd7edce14f7ac581` |
| Slide deck | TU Delft AE1102, *Introduction to Aerospace Engineering II* | [TU Delft OCW](https://ocw.tudelft.nl/wp-content/uploads/AE1102_Space_Slides_15-16.pdf) | 58 | PowerPoint, merged with iText | `eea5609ce48905e1435dc41eab1d363eddbad0cf86047116a99de28dd0f0e2ed` |

The H.4.1 URL is a weekly release, so it serves a new document each week. The hash
identifies the one that was measured.

---

## PDF to Word (FR-201)

| Document | Time | Text boxes | Text in boxes | Flowing paragraphs | Tables | Images | Form fields | Word recall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CV (Northwestern) | 0.8 s | 110 | **100%** | 0 | 0 | 3 | — | 100% |
| CV (ULM) | 0.6 s | 180 | **100%** | 0 | 0 | 0 | — | 100% |
| H.4.1 report | 1.0 s | 1,038 | **100%** | 0 | **0 of ≥9** | 1 | — | 98.2% |
| W-9 form | 0.9 s | 765 | **100%** | 0 | 0 | 0 | **0 of 23** | 99.7% |
| JFK scan | 2.7 s | 0 | — | 0 | 0 | 36 | — | **0%** |
| Deck, as Word | 2.6 s | 270 | **100%** | 0 | 0 | 114 | — | 99.2% |

Text boxes are counted once each. LibreOffice writes every box twice, as a DrawingML
shape and as a VML fallback, and the raw count is double. "Flowing paragraphs" means text
in the body of the document rather than inside a box.

### What someone who opens the file gets

**The text is all there, and that is the only part that works.** Recall is 98–100% on
every document that has a text layer, so nothing is lost. Nothing is usable as a Word
document either:

- **Every line is its own box, and often a fragment of a line is too.** In the
  Northwestern CV, *Master's Research Project: "* is one box and *What on-the-job
  experiences at a college union relate most strongly with undergraduate* is the next.
  Editing a bullet does not reflow it, a sentence cannot be lengthened without
  overlapping the line below, and selecting a paragraph selects one line.
- **Reading order is position order, interleaved across columns.** The CV's margin
  callout is split into lines and shuffled between the lines of the body:
  *Highlight any relevant experience within / University of Virginia, Charlottesville, VA /
  higher education through internships, / Bachelor of Science in Psychology*. This is the
  order that copy and paste produce, and that a screen reader reads, which also matters
  for accessibility.
- **Tables are not tables.** H.4.1 is a report made almost entirely of tables, and the
  output contains none. Each cell is a box, so a column cannot be resized, sorted or
  summed.
- **A form stops being a form.** The W-9's 23 fields and checkboxes are gone. The
  checkbox outlines survive only as drawn squares.
- **A scan becomes 36 pictures in a Word file.** It looks identical to the source and
  contains no text. The user finds this out only after they download it.
- **Layout defects that are not caused by fonts.** With metric-compatible fonts
  installed, the CV still shows bullet glyphs landing mid-word ("Conduct inte•rnship"),
  continuation lines placed outside their indent, and two lines of the *Master's Research
  Project* entry drawn on top of each other.
- **Font substitution makes it worse.** The engines image has only DejaVu, which is wider
  than the fonts these documents use, so the fixed-width boxes clip their text:
  "EDUCATIO", "Certificatio", "Sign Her". Metric-compatible fonts fix the Calibri text (the
  CV's callouts reappear) but not faces nobody ships, such as Goudy Old Style or the W-9's
  Helvetica Neue LT Std. A user whose machine has those fonts would see less clipping. The
  defects in the list above would remain.

Visually, the output is a fair likeness of the page. Structurally, it is the page
redrawn out of text boxes. That is what people mean when they say a PDF-to-Word
converter is bad, and it is the case ASM-05's risk column describes.

**Verdict for FR-201: fails.** The requirement asks for text, basic formatting and image
placement to be *preserved*. Text and image placement are preserved. Basic formatting
survives only as the look of the page, not as anything the user can edit.

## PDF to PowerPoint (FR-205)

| Document | Time | Slides | Shapes | Pictures | Word recall |
| --- | --- | --- | --- | --- | --- |
| TU Delft deck | 1.9 s | 58 of 58 | 419 | 114 | 99.0% |
| Northwestern CV, as a deck | 0.6 s | 1 of 1 | 314 | 3 | 100% |

One slide per page, as FR-205 requires. The deck round-trips with no visible difference
on the slides that were inspected. About seven shapes per slide is what a presenter would
have built anyway. The weakness that sinks PDF to Word matters much less here: a slide
*is* a page of positioned boxes, and people edit slides by moving boxes. A CV converted
to PowerPoint is as unusable as the Word version (314 shapes on one slide), but that is
not a case the tool exists for.

**Verdict for FR-205: passes.** It inherits two obligations, listed under *Other
findings*: the provenance scrub, and refusing a scan rather than returning pictures of it.

## PDF to Excel (FR-203)

**No result, because there is no engine.** The adapter refuses this direction with
`UnsupportedFormat` before anything runs, and it is right to. LibreOffice can only open a
PDF in its drawing component, and a drawing cannot be exported as a spreadsheet. This is
a missing capability, not a licence problem: LibreOffice was never going to produce
FR-203.

A first check of a permissively licensed table extractor, pdfplumber (MIT), on H.4.1 with
default settings found a table region on 9 of the 11 pages, but it dropped the row-label
column and the last column (page 2 came back 3 columns wide; it should be 5). So the
regions can be found, and getting the columns right needs tuning per layout. This is a
signal and not a validation. It is consistent with the SRS calling FR-203 the weakest of
the set and requiring the interface to say that accuracy depends on the source.

---

## Other findings

These are not about quality. They came up during the run and the implementation is
bound by them.

1. **The PDF import path runs Poppler, which is GPL.** LibreOffice reads a PDF through
   `xpdfimport`, a helper program in `libreoffice-core-nogui` that is linked against
   `libpoppler` 25.03 (Debian records its licence as *GPL-2 or GPL-3*). This affects
   FR-201 and FR-205 only. The office-to-PDF direction does not use it. It runs as a
   separate program in a container, is not linked into the product, and GPL is not a
   network-copyleft licence, so LIC-03 as the SRS words it is not engaged. **But
   CLAUDE.md's licence rule lists GPL by name**, and the Dockerfile only refuses AGPL
   engines. The two statements disagree. The SRS wins where they conflict, but this is the
   owner's call under OI-01, not engineering's, and it belongs in the LIC-01 register
   either way.
2. **LibreOffice stamps every Office file it writes.** `docProps/app.xml` carries
   `<Application>LibreOffice/26.8.3.1$Linux_AARCH64 …</Application>`, which names the
   product, its version and the server's CPU architecture. FR-801 forbids that. The PDF
   direction already strips it with qpdf. The Office direction needs its own scrub of the
   OOXML package, which does not exist yet.
   *Since resolved:* `packages/engines/src/office/package.ts` rewrites the package's
   properties and theme names on every Office output (shipped with FR-205).
3. **The production image has one font family.** DejaVu is the only one installed, so
   Word to PDF (FR-202), which has already shipped, also renders every Calibri, Cambria,
   Arial and Times document in a substitute. The clipping seen above happens in those
   outputs too. Carlito (OFL), Caladea (Apache-2.0) and Liberation 2 (OFL) are
   metric-compatible and are in Debian. This is worth doing regardless of what is decided
   about FR-201.
   *Since resolved:* the engines image now installs Carlito, Caladea, Liberation and
   `fonts-noto-core`, and `docker/engines/fonts.conf` makes Urdu fall back to Noto Nastaliq
   Urdu instead of Noto Kufi Arabic. `libreoffice.test.ts` checks both in the image.
   `fonts-urw-base35` was left out, because Debian ships it under AGPL-3.0 with a font
   exception.
4. **Encrypted input is refused before the engine runs**, as `PasswordRequired`. This is
   already in `conversionRefusal` and needs nothing new.
5. **Speed is not the constraint.** The slowest conversion was 2.7 s for 36 scanned
   pages, far inside FR-223's 120 s and PR-09. These times were measured on Apple Silicon
   under Docker Desktop. They are not a production figure, but the gap is large enough
   that a production server is not going to close it. This is LibreOffice only. Docling is
   much slower (see [Docling](#time-and-memory)).
6. **OCR PDF (FR-208) refuses the JFK scan.** Its 36 pages are 1-bit images compressed as
   CCITT Group 4, which is what most black-and-white office and archive scanners write,
   along with JBIG2. The scan finder reads only JPEG and Flate images, so it counts every
   page as unreadable and the job fails with `unreadable-scan`. FR-208 has already
   shipped, and this is a gap in it, not in any of the conversions here. Reading CCITT and
   JBIG2 needs a decoder that qpdf does not have. PDFium, already inside the Docling image,
   rendered all 36 pages without trouble.
   *Since resolved:* the engines image now carries PDFium (through pypdfium2), and OCR PDF
   draws every scan qpdf does not decode: fax, JBIG2, JPEG 2000, palettes and inverted
   pictures. The JFK scan is read, all 36 pages.

---

## What this means for FR-201 to FR-206

| Requirement | Engine result | Consequence |
| --- | --- | --- |
| FR-202, FR-204, FR-206 | Already shipped; not re-measured | Finding 3 (fonts) applies to them |
| **FR-205** | **Passes** | Can be built on LibreOffice now, with the scrub (finding 2) and a scan refusal |
| **FR-201** | **Fails** | Not built on LibreOffice's PDF import. Built on Docling's reflow instead: see [As built](#fr-201-as-built) |
| **FR-203** | **No engine** | Docling passed on H.4.1, and FR-203 is built on it: see [As built](#fr-203-as-built) |

The options for FR-201 are the project owner's to choose. They are not re-argued here:

- **Ship on LibreOffice, described honestly.** The route says plainly that the Word file
  reproduces the layout as positioned text and is suited to copying text out and small
  corrections, not to rewriting. Scans are refused and pointed to OCR PDF (FR-208). This
  is fast to build, and it is still the outcome ASM-05 warns about, stated openly instead
  of hidden.
- **Find an engine that reconstructs structure**: paragraphs, tables, reading order. A
  candidate has to pass the licence gate, and that rules out the best-known ones (pdf2docx
  depends on PyMuPDF; MuPDF itself is excluded by OI-01; Marker is GPL-3.0). Docling (MIT)
  does layout and table reconstruction and may also serve FR-203, but it is a
  machine-learning stack of several hundred MB that would run inside the 120 s job. It
  would need its own OI-04 run against this corpus.
- **Hold FR-201** and record ASM-05 as failed, under LIC-04's "functional limitation"
  wording, until one of the above is settled. FR-201 is priority M, so holding it is an
  amendment to the SRS, not a backlog item.

A commercial SDK run on the operator's own server is also an option in principle. A
hosted conversion API is not, because INV-6 forbids file content reaching a third party.

---

## Docling (FR-201 and FR-203)

[Docling](https://github.com/docling-project/docling) 2.159.2 (MIT) rebuilds a PDF's
structure with machine-learning models: page layout, reading order and table cells. It was
run on the same corpus under production limits: `--network none`, read-only, non-root, one
core (`API_SANDBOX_CPU_MILLIS=1000`) and 2 GB with no swap (`API_SANDBOX_MEMORY_MB=2048`).
Models came from the image and nothing was fetched at run time. Table structure used
TableFormer in ACCURATE mode. For Word, Docling's HTML was turned into `.docx` by the
LibreOffice in the engines image. That step took about a second and is the same HTML
import FR-206 already uses.

### PDF to Word through Docling

| Document | Docling time | Text in boxes | Paragraphs | Tables | Images | Form fields | Word recall |
| --- | --- | --- | --- | --- | --- | --- | --- |
| CV (Northwestern) | 4.4 s | 0% | 34 | 0 | 0 | — | **94.6%** |
| CV (ULM) | 6.2 s | 0% | 37 | 0 | 0 | — | 99.1% |
| H.4.1 report | 116.3 s | 0% | 1,227 | **11** | 1 | — | 97.0% |
| W-9 form | 20.0 s | 0% | 285 | 4 | 0 | **0 of 23** | 97.6% |
| JFK scan, OCR'd first | 80.1 s¹ | 0% | 442 | 1 | 71 | — | 90.9%² |
| Deck, as Word | 92.4 s | 0% | 133 | 0 | 60 | — | 95.2% |

¹ At 8 GB; see memory, below. ² Against Tesseract's own text. What is missing is the
repeated page furniture ("Page", the archive's DocId stamp on every page) and OCR noise.

Headings arrive as Heading 2, list items as real Word numbering, and table cells as
real Word tables. Anyone who converts a CV to edit it gets a document they can edit,
which is what the LibreOffice output was not.

What it gets wrong:

- **It does not keep the page's look.** Fonts, sizes, alignment, columns, rules and
  spacing are dropped. The output is a plain document in default styles, and the CV's
  right-aligned dates become lines of their own, as the output re-rendered beside
  the source shows. Keeping the look would mean writing the styles from the PDF
  ourselves. Docling reports what each block is, not how it was drawn.
- **It silently dropped content.** The Northwestern CV's last two lines (the Technical
  and Language skills) were classed as a *page footer* and left out, under a SKILLS
  heading that is now empty. Docling keeps running headers and footers in a separate
  layer and leaves them out by default. That is right for page numbers and wrong for
  anything it misclassifies. Including that layer stops the loss but brings back
  every repeated header and footer.
- **Reading order slips in two-column layouts.** A sidebar tip on the CV was merged into
  the degree line, and one date landed under the next section's heading.
- **Forms are not rebuilt.** The W-9's 23 fields are gone. Its 8 checkboxes were
  recognised as checkboxes but arrive as text, and the 6 pages flow to 13.
- **Scans need OCR first.** Docling's own OCR (RapidOCR) has no Urdu, and in this
  image it failed to load its model under current PyTorch. The design would be this
  product's OCR PDF job first, then Docling on the text layer. Finding 6 is why that
  could not be run as-is.

### PDF to Excel through Docling

Every figure on the 11 pages of H.4.1 was compared with the source text, row by row and in
order. **All 142 data rows Docling extracted carry the source's figures, in order.** The
script matched 141 of them identically, and its two apparent misses are not errors:

- The source's own text layer runs "0+ 22,434" together, which tripped the parser. The
  figures are right.
- The "1" on "Credit Facilities LLC:" is a footnote marker.

No data row was left out. Multi-line labels were joined correctly where the source wraps
them.

What the spreadsheet still needs is ours to write, not Docling's:

- **Figures arrive as text.** "6,708,958" has to become a number, or Excel cannot add
  it up.
- **A sign can be split from its value.** The same change column carries "+" in one
  cell and "396" in the next in one table, and "+ 165,978" in a single cell in another.
- **Multi-row headers are flattened** with a separator ("Averages of daily
  figures.Week ended.Dec 30, 2026").
- **Two empty tables** (0 × 0) came from the slide deck and would become empty sheets.

**FAST table mode is not an option.** It took 62 s instead of 108 s, but it merged
adjacent rows into one on 4 of its 140 rows. One cell read "0 -173,926": figures from two
different rows. A spreadsheet with a wrong number in it is worse than no spreadsheet.

This is one report with ruled tables and a text layer. Borderless tables and scanned
tables were not measured. The SRS's caution about FR-203 still applies, and the interface
should still say that accuracy depends on the source.

### Time and memory

| Run | Time | Peak RSS | Within 2 GB? |
| --- | --- | --- | --- |
| H.4.1, 11 pages, ACCURATE, 1 core | 116.3 s | 1,799 MB | yes, **4 s under the 120 s limit** |
| H.4.1, same, 2 cores | 61.4 s | 1,563 MB | yes; tables identical to 1 core |
| Deck, 58 pages, 1 core | 92.4 s | 2,335 MB³ | yes |
| JFK scan OCR'd at 8-bit, 36 pages | 80.1 s at 8 GB | 7,281 MB | **no**: killed at 2 GB (default and tuned⁴) and at 4 GB |
| JFK scan as published (1-bit), tuned⁴ | 59.4 s | 1,953 MB | yes, 95 MB to spare |

³ RSS counts memory-mapped model weights the kernel can drop. The container was not
killed. ⁴ Page queue 2 and batch size 1. Docling's default queues up to 100 pages ahead
of the models, and with the default settings the same document was killed at 2 GB.

- Table-heavy pages cost about 10 s each on one core and 5.6 s on two. A 120 s job on
  two cores therefore holds about 20 such pages, and FR-203 needs a page cap or a longer
  limit for this operation.
- Text-only pages are cheap: the CVs took 4 to 6 s.
- Memory grows with the size of the page images. The tuned settings are required, and
  this scan stored as 8-bit greyscale did not fit at all.

### Licences

The image's 108 Python packages contain no GPL, AGPL, SSPL or unknown licence. Docling,
docling-parse and docling-ibm-models are MIT, PyTorch's licence is a conjunction of
permissive ones (Apache-2.0, BSD, MIT, BSL-1.0, ISC, Zlib), RapidOCR is
Apache-2.0, and pypdfium2 is Apache-2.0 / BSD-3-Clause. The GPL text `pip-licenses`
prints is the GCC runtime library exception, bundled in a wheel. The model weights are:

- layout (Heron): Apache-2.0
- TableFormer (`docling-models`): CDLA-Permissive-2.0
- figure classifier: MIT
- form-field classifier: Apache-2.0
- code and formula model: CDLA-Permissive-2.0; not needed and could be left out
- OCR (PP-OCR via RapidOCR): Apache-2.0

No licence is a barrier.

The image is 5.1 GB. The models are 1.4 GB, and Python, PyTorch and their libraries make
up most of the remaining 3.7 GB. The 611 MB formula model is unused and could be dropped.

Docling would be a second engine image with a new adapter, behind the existing
`DocumentConverter` capability or a new extraction capability for FR-203. INV-2 holds
either way.

### Verdict

| | LibreOffice | Docling |
| --- | --- | --- |
| **FR-201** | Looks like the page; not editable | Editable; does not look like the page; can drop content unannounced |
| **FR-203** | Cannot | Every figure correct on the one report measured; needs our number clean-up and two cores |

Docling is a good engine for FR-203 and a partial one for FR-201. For PDF to Excel, it
passes. For PDF to Word, it solves the problem OI-04 found and adds two others: the look
of the document and silent omissions. Whether an editable document in plain styles is
what users mean by "PDF to Word" is the owner's call. A user who chose this tool to edit
their CV would probably rather have it than a hundred text boxes, and would notice the
missing skills only if they compared the two.

### FR-203 as built

Built on Docling as above, with these decisions:

- **A second image**, `docker/layout`: Docling, CPU-only PyTorch and two models (Heron
  layout and TableFormer), pinned package by package. It is 1.2 GB compressed, against the
  evaluation image's 1.8 GB, because the unused code-and-formula, picture and OCR models
  are left out. Its build refuses a Python package that declares a copyleft licence.
- **Two cores** (`ENGINE_LAYOUT_CPU_MILLIS=2000`) and **a 15-page limit**
  (`ENGINE_LAYOUT_MAX_PAGES`). H.4.1's 11 pages took 64 to 66 s under production
  limits, about 6 s a page with the models' loading. A longer document is refused from its
  page count before any model loads, as `too-many-pages`, with a message that points to
  Split PDF.
- **ACCURATE table mode, no OCR, one page in flight**, as measured.
- **The workbook is ours.** Docling returns cells. `packages/engines/src/office` turns them
  into numbers with the document's own formatting, folds a sign split from its value, keeps
  spanning headers merged, drops empty tables, and writes the `.xlsx` with no part that
  names a writer. openpyxl reads it back, figures typed as numbers, in the suite.
- **Refusals instead of empty output:** every page a scan is `scanned-document`; no table
  found is `no-tables`.

Two more limitations were found while writing the suite, on ruled tables drawn by hand:

- **A narrow table is not found at all.** Three short columns about 150 points wide were
  missed with four rows and with eight, with or without a heading. The same table with its
  columns widened to report width was found. Docling finds tables by how the page looks,
  and a small one reads as text.
- **The header row is not always marked.** On H.4.1, Docling marked one to three header
  rows on every table. On the drawn tables, with a bold, shaded first row, it marked none.
  So the header styling and the frozen header row the workbook gives are a best case, not
  a promise.

The route says that the result depends on the table, and to check it against the PDF.

### FR-201 as built

Docling reads the PDF in the layout image and writes HTML. The engines image's LibreOffice
then imports that HTML as a Word document, through Writer's own HTML filter, not the web
editor's. LibreOffice never opens the PDF, so none of its text boxes reach the output. The
same two cores as FR-203 apply, with a page limit of its own. The decisions:

- **A 60-page limit** (`ENGINE_LAYOUT_REFLOW_MAX_PAGES`), not PDF to Excel's 15. Running
  text costs about a second a page on two cores, where a page of tables costs about six.
  The 58-page deck took 62.8 s through the whole job at the real 120 s deadline, and the
  suite converts 60 drawn pages of text inside it. The cost is that a document that is
  mostly tables is now accepted at up to 60 pages: past about 18 such pages, it runs to
  the deadline and fails as a timeout after two minutes, instead of being refused at
  once. FR-223 fixes the deadline, so only the limit could move.

- **Running headers and footers are left out by rule, not by the model's judgement.**
  Docling's page-furniture layer is what dropped the CV's skills lines, so the adapter
  keeps everything in it except text that repeats on two or more pages, or is a page
  number. A repeated line is matched with its page number stripped, so "Acme report 3"
  and "Acme report 4" count as the same footer.
- **Text inside a picture is kept.** Docling sometimes reads a heading, or a whole table,
  as a picture. Where a picture covers text in the PDF's text layer, that text is written
  as a paragraph under the picture, so the words are not lost. The suite's drawn table
  was read as a picture once a footer was added to its page; its words arrived in order,
  as one paragraph.
- **Pictures are embedded in the HTML**, at 1.5 times the page's resolution, and any
  reference that is not embedded data is removed. LibreOffice runs with no network, so
  nothing in the document can point outside it.
- **Plain styles.** Body and headings are set in Calibri 11 pt. One font family only:
  LibreOffice's importer reads a CSS font list as a single font's name. Table cells get
  ruled borders. The document's own title, author and dates are written; nothing names
  Docling or LibreOffice (FR-800 to FR-802).
- **Refusals:** every page a scan is `scanned-document`, with the route pointing to OCR
  PDF first. More than 60 pages is `too-many-pages`.

The corpus again, through the real job under production limits (2 cores, 2 GB, 120 s):

| Document | Job time | Paragraphs | Tables | Images | Text boxes | Word recall |
| --- | --- | --- | --- | --- | --- | --- |
| CV (Northwestern) | 6.1 s | 35 | 0 | 0 | 0 | **97.9%** (evaluation: 94.6%) |
| CV (ULM) | 7.2 s | 37 | 0 | 0 | 0 | 99.1% |
| H.4.1 report | 65.8 s | 1,227 | 11 | 1 | 0 | 97.0% |
| W-9 form | 16.1 s | 286 | 4 | 0 | 0 | 97.6% |
| Deck (58 pages) | 62.8 s | 139 | 0 | 60 | 0 | 98.6% |
| JFK scan, OCR'd first (36 pages) | 47.2 s | 507 | 1 | 69 | 0 | 95.4% |

Under a 15-page limit, the deck and the JFK scan were refused in under a second. Both
convert under the 60-page limit. The skills lines the evaluation lost are back, and the
CV's footer and page numbers are gone. Every time here was taken on an Apple Silicon
laptop. CI's runner ran the same container suites about 1.5 times slower, which would put
the deck near 94 s: inside the deadline, with about 25 s to spare. A server core slower
than that leaves less, and the limit is the setting to lower if deadlines start to bite.

What users will still meet, and what the route says:

- **The look is not kept.** Fonts, positions, columns and spacing are not copied.
- **Reading order slips in two-column layouts.** On the Northwestern CV, "June 2012" is
  still under the wrong heading, and the sidebar tip is still merged into a degree line.
- **Short lines can merge.** The CV's two skills lines arrive as one paragraph.
- **Form fields become text** (W-9: 0 of 23 fields kept).
- **Scans need OCR PDF first.**

---

## Reproducing this

Fetch the corpus from the URLs above and check the hashes. For each PDF, call
`LibreOfficeConverter.convert({ document, conversion: { from: 'pdf', to } })` with a
`ContainerLauncher` on `misterpdf-engines:test`, and write the output. The structure
counts come from parsing `word/document.xml`, counting `w:txbxContent` inside
`mc:Choice` only (the VML fallback duplicates each box), `w:tbl`, `a:blip`, `w:ffData`
and `w:sdt`. The appearance check converts each output back to PDF through the same
adapter. The font control is the same run on an image that adds `fonts-liberation2`,
`fonts-crosextra-carlito`, `fonts-crosextra-caladea` and `fonts-urw-base35` to the
engines image. Those packages pull in no Ghostscript, and the engines Dockerfile's AGPL
check passed at the time. The URW fonts were only for this measurement: the production
image leaves them out (finding 3).

The Docling image is `python:3.12-slim` with CPU PyTorch, `docling` and `openpyxl`, and
models fetched at build time by `docling-tools models download`. Each document ran in its
own container with the limits above, exported to HTML (pictures embedded), Markdown and,
one sheet per table, `.xlsx`. The HTML went to `.docx` with
`soffice --infilter="HTML (StarWriter)" --convert-to docx`. The cell check reads each
source page's text with pdfplumber, takes every line that ends in figures as a data row,
and looks for a table row whose figures are identical and in the same order.
