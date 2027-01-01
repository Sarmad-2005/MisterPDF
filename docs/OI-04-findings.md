# OI-04 — conversion output quality

## Findings

| Field | Value |
| --- | --- |
| Open issue | OI-04, validation of ASM-05 |
| Status | **Closed for the current engine: ASM-05 does not hold for PDF to Word.** Holds for PDF to PowerPoint. PDF to Excel has no engine |
| Date | 2027-01-01 |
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
   that a production server is not going to close it.

---

## What this means for FR-201 to FR-206

| Requirement | Engine result | Consequence |
| --- | --- | --- |
| FR-202, FR-204, FR-206 | Already shipped; not re-measured | Finding 3 (fonts) applies to them |
| **FR-205** | **Passes** | Can be built on LibreOffice now, with the scrub (finding 2) and a scan refusal |
| **FR-201** | **Fails** | Building the interface on this engine ships the outcome ASM-05 names. Needs a decision |
| **FR-203** | **No engine** | Needs an engine: a new capability and an addition to the image. Needs a decision |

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
