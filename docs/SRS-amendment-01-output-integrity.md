# SRS Amendment 01 — Output integrity

Dec 28, 2026 · **Adopted 28 Dec 2026** · [SRS.md](SRS.md) v1.1 → v1.2

Applied to the specification by direction of the project owner. FR-800 to FR-802 are
normative; read them in Section 3.2.10 of the specification, which is the authoritative
text. This document is retained as the record of why they say what they say — in particular
Section 3, the readings considered and not adopted, which the specification does not carry.

The Approval table in the specification remains unsigned, as it was for versions 1.0 and
1.1. Adoption here records the owner's direction and does not stand in for the technical
reviewer's sign-off.

---

## 1. Why

The specification does not say that a tool shall leave alone the parts of a document the
user did not ask it to change. It was never stated because it never needed stating — until
an implementation did the opposite in twelve tools at once and no requirement was available
to call it a defect.

**What happened.** pdf-lib, the component named in Appendix C for the FR-100 series, writes
`/Producer`, `/ModDate` and — where the document carried none — `/Creator` and
`/CreationDate` into every document it opens or creates, unless configured otherwise. The
default is on. So a user who rotated one page of a contract received a document reporting
that it had been produced by pdf-lib and last modified at the moment they pressed the
button. The original modification date was destroyed and not recoverable from the output.

It was found only because FR-121 (Edit metadata) made it impossible to ignore: a strip-all
action cannot return a document reporting `Producer: pdf-lib`. Every other tool had shipped
with it, no test had noticed, and — the point of this amendment — **no requirement had been
breached**, because the specification is silent.

The component is replaceable and the defect is fixed. The silence is what wants amending:
the next engine, in any tier, has the same default for the same reason, and Section 1.6
reserves no normative force to Appendix C to catch it.

## 2. Amendment

### 2.1 Insert a new subsection after 3.2.9

> #### 3.2.10 Output integrity (FR-800)
>
> Requirements in this subsection apply to every tool in every tier.
>
> | ID | Requirement | Pri |
> | --- | --- | --- |
> | FR-800 | An operation shall preserve the document metadata of its input, except where altering that metadata is the operation the user requested. Document metadata means the document information dictionary and any XMP packet, at document and at page level | M |
> | FR-801 | No operation shall record in its output the identity of the software, library or service that performed it, except where a format standard requires that identification (FR-209) | M |
> | FR-802 | No operation shall write, replace or refresh a date in document metadata. The strip-all action of FR-121 may remove dates; no operation shall add one | M |
>
> FR-800 originates from an implementation defect rather than from analysis, and is stated
> because the defect was not a breach of anything. A processing component that writes its own
> provenance into output is the normal case rather than the exceptional one, in every tier:
> the same default exists in the document-conversion and rasterization engines named in
> Appendix C. A requirement that mentioned only the client tier would reproduce the original
> error, which was fixing the loading path and leaving the creation path untouched.
>
> FR-801 is a product position and not a format one. ISO 32000-1 permits `/Producer` to name
> the application that produced a document, and most software fills it in. The product's
> principal differentiator, stated per tool under DP-02, is that the document does not leave
> the user's device; a document that arrives at its destination naming the toolchain that
> touched it discloses to the recipient something the product undertook not to disclose even
> to the operator. The exception for FR-209 is necessary rather than conceded: ISO 19005
> requires a conforming archival document to identify its producer, so an archival conversion
> that withheld it would not conform to the standard the requirement exists to meet.
>
> FR-802 resolves an ambiguity FR-800 leaves open, which is why it is stated separately. A
> modification date refreshed by an operation that did modify the document can be argued to
> be correct, and under FR-800 alone that argument would be available. It is refused on the
> asymmetry: a stale modification date misleads nobody who knows when they edited their own
> document, while a destroyed one cannot be recovered from the output by anyone. The same
> reasoning forbids supplying a creation date to a document that has none — the document was
> not created at the moment it was processed, and a date invented by this system is a false
> statement about a document the user will send to somebody else.
>
> Verification requires, per tool, evidence from the tool's own output that it carries no
> metadata its input did not. Evidence read from the object graph rather than from the
> serialized bytes: metadata is written inside compressed object streams in every current
> producer, so a textual search of an output file reports absence whether or not the entry is
> there, and constitutes no evidence either way.

### 2.2 Add to Document Control

> | 1.2 | 2026-12-28 | Muhammad Sarmad Hassan | Output integrity added as FR-800 to FR-802, following an implementation defect in the FR-100 series. |

### 2.3 Add to Appendix A — Traceability

> | Output integrity | FR-800 to FR-802 | 1 onward, applicable to every tier |

### 2.4 No other change

FR-121 is unchanged. FR-802 names it as the one operation permitted to remove dates, which
is within what FR-121 already specifies as a strip-all action; no new capability is granted
to it, and in particular FR-121 is not extended to let a user set a date.

No design constraint is proposed. DC-10 already requires engines to sit behind an internal
abstraction, which is what makes FR-800 to FR-802 enforceable in one place per tier rather
than per tool.

## 3. Considered and not proposed

**Scoping it to the client tier.** Rejected. The server tier converts through components with
the same default, and the AI tier's FR-304 returns a document. A requirement under FR-100
would have had to be restated twice, and the second restatement is the one that gets
forgotten — which is exactly how the original defect survived: the loading path was fixed
and the creation path, four lines away, was not.

**Stating it per field, by format correctness.** Rejected as unworkable in a specification.
The correct treatment of `/Producer`, `/Creator`, `/CreationDate` and `/ModDate` differs for
each under ISO 32000-1, and three of the four admit a defensible reading in which the
processing software may write them. A requirement that turned on those readings would be
argued about per tool. FR-800 to FR-802 instead state what the product undertakes, which is
stricter than the format and uniform across it.

**Leaving the modification date to the implementation.** Rejected, because it is the only
part of this that a reasonable engineer would decide the other way, and leaving it unstated
is what produced the defect. The weaker alternative offered to the owner — adopt FR-800 and
FR-801, and hold the date question open as OI-11 against Phase 2 — was **not taken**. FR-802
is adopted as drafted, and the date question is settled rather than deferred.

## 4. Status of the implementation

The defect was corrected in the FR-100 series before this amendment was written, under the
reading the amendment has now made normative, and the correction is covered by a per-tool
assertion generated for every client tool. Adoption therefore ratifies current behaviour for
Phase 1 and constrains Phases 2 and 3, where the same defect has not yet had the opportunity
to occur.

One user-visible question is left open and is **not** settled by FR-800 to FR-802: documents
that this system assembles from several sources — merge, split, extract — currently carry no
metadata at all, because nothing is copied into them and FR-801 forbids inventing any.
Whether such a document should inherit the metadata of its source, and of which source where
there are several, is a product question this amendment deliberately does not answer. It is
not a defect under FR-800, which concerns metadata an operation alters rather than metadata
it declines to carry forward.

It was subsequently raised as OI-11 against Phase 1 launch, in specification version 1.3, on
the owner's direction. That is a separate decision from this amendment and is recorded as
one: nothing in FR-800 to FR-802 settles it, and the current behaviour — such documents carry
no metadata — holds while it is open.
