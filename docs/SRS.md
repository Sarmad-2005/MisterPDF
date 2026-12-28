# Software Requirements Specification

## MisterPDF

Dec 28, 2026 · Muhammad Sarmad Hassan

Prepared in accordance with IEEE Std 830-1998, Recommended Practice for Software Requirements Specifications.

## Document Control

| Version | Date | Author | Description of change |
| --- | --- | --- | --- |
| 1.0 | 2026-12-26 | Muhammad Sarmad Hassan | Initial specification. Phases 1–3. |
| 1.1 | 2026-12-26 | Muhammad Sarmad Hassan | Product branded MisterPDF. DC-04 revised, OI-02 closed. |
| 1.2 | 2026-12-28 | Muhammad Sarmad Hassan | Output integrity added as FR-800 to FR-802, following an implementation defect in the FR-100 series. |
| 1.3 | 2026-12-28 | Muhammad Sarmad Hassan | OI-11 raised: metadata inheritance in tools that rebuild a document. |

### Approval

| Role | Name | Date |
| --- | --- | --- |
| Author | Muhammad Sarmad Hassan |  |
| Technical reviewer | Muhammad Hamdan Rauf |  |
| Project owner | Muhammad Sarmad Hassan |  |

## 1. Introduction

### 1.1 Purpose

This document specifies the functional and non-functional requirements for the PDF Tools Platform, a web-based document processing service. It is intended for the engineering team implementing the system, and serves as the agreed basis for design, implementation, testing and acceptance.

The intended audience is the development team, the QA function, and the project owner approving scope.

### 1.2 Scope

The software product is a browser-accessible platform providing 41 document processing tools across three delivery phases. The product is branded MisterPDF.

The system shall:

- Perform PDF manipulation operations entirely within the user’s browser where technically feasible
- Perform document format conversions on application servers where browser execution is not feasible
- Provide AI-assisted document operations to authenticated subscribers
- Provide programmatic access and organization-level account administration to enterprise customers
- Generate revenue through display advertising on free tools, subscription on the AI tier, and usage-based billing on the programmatic interface

The system shall not provide image background removal or image watermark removal. These were excluded on cost and policy grounds. Regionally specific document preparation tools, discussed during scoping, are outside the scope of this version.

### 1.3 Definitions, Acronyms and Abbreviations

| Term | Definition |
| --- | --- |
| AcroForm | The interactive form specification defined within PDF 32000-1 |
| AGPL | GNU Affero General Public License, a copyleft licence extending obligations to network-delivered software |
| API | Application Programming Interface |
| CLS | Cumulative Layout Shift, a Google Core Web Vitals metric |
| FR | Functional Requirement |
| LCP | Largest Contentful Paint, a Core Web Vitals metric |
| MoR | Merchant of Record, a payment intermediary that acts as the selling entity |
| NFR | Non-Functional Requirement |
| OCR | Optical Character Recognition |
| OIDC | OpenID Connect, a federated identity protocol |
| OPFS | Origin Private File System, a browser-local storage API |
| PDF/A | ISO 19005 archival subset of the PDF specification |
| RBAC | Role-Based Access Control |
| RPM | Revenue Per Mille, advertising revenue per 1,000 page views |
| SAML | Security Assertion Markup Language, a federated identity protocol |
| SLA | Service Level Agreement |
| SSO | Single Sign-On |
| WASM | WebAssembly, a portable browser execution format |

### 1.4 References

| Ref | Document |
| --- | --- |
| R1 | IEEE Std 830-1998, Recommended Practice for Software Requirements Specifications |
| R2 | ISO/IEC/IEEE 29148:2018, Systems and software engineering — Requirements engineering |
| R3 | ISO 32000-1:2008, Document management — Portable Document Format |
| R4 | ISO 19005-1 to -4, Document management — Electronic document file format for long-term preservation |
| R5 | PDF Tools Site — Feature Scope (companion document, this project) |
| R6 | W3C Web Content Accessibility Guidelines (WCAG) 2.1, Level AA |
| R7 | Google AdSense Program Policies |

### 1.5 Overview

Section 2 describes the product in general terms, including its perspective, functions, users, constraints and dependencies. Section 3 contains the detailed requirements, each uniquely identified and individually verifiable. Appendices provide a traceability matrix and a register of open issues.

Requirement priorities use the following scale: **M** (Mandatory, required for the phase to ship), **S** (Should, expected but deferrable), **C** (Could, desirable).

### 1.6 Document Conventions

This specification states what the system shall do, not how it shall be built. No requirement prescribes a programming language, framework, library or vendor.

Where a platform capability is named — for example a WebAssembly-capable browser runtime — it identifies a dependency the system relies on, not a chosen implementation.

Candidate components evaluated during scoping are recorded in Appendix C for information only. They carry no normative force. Any component satisfying the stated requirements may be substituted without amendment to this specification.

Requirement identifiers are stable. A withdrawn requirement retains its identifier, marked as withdrawn, and is not reused.

## 2. Overall Description

### 2.1 Product Perspective

The product is a new, self-contained system. It is not a component of, nor a replacement for, any existing system in the organization.

It operates within the following external context:

| External entity | Relationship |
| --- | --- |
| User’s web browser | Primary execution environment for client-side tools; must provide a WebAssembly runtime, background worker threads and the File API |
| Application server | Executes server-side conversions; organization-owned hardware |
| Content delivery network and web application firewall | Static asset delivery, caching, rate limiting, bot challenge |
| Advertising network | Serves display advertising; imposes content policy obligations |
| Merchant of Record | Processes subscription payments and remits to the organization |
| Large language model provider | Serves AI tier operations; the only metered external dependency |
| Enterprise identity providers | Authenticate organization users via federated identity protocols |
| Enterprise customer systems | Consume the programmatic interface directly |

The defining architectural characteristic is that the majority of processing occurs on the client. This is a deliberate departure from comparable products, which process server-side, and it is the basis of the product’s privacy claim. This specification treats that characteristic as a requirement (FR-100), not as an implementation choice.

### 2.2 Product Functions

The system provides document processing organized into four capability groups.

| Group | Count | Execution | Access | Phase |
| --- | --- | --- | --- | --- |
| PDF manipulation and extraction | 26 | Client | Anonymous | 1 |
| Document format conversion | 10 | Server | Anonymous, rate-limited | 2 |
| AI-assisted document operations | 5 | Server plus external model provider | Authenticated subscriber | 3 |
| Programmatic interface | — | Server | Enterprise customer, authenticated by key | 3 |
| Organization administration | — | Server | Enterprise administrator | 3 |

Supporting functions, specified in Section 3.2.3:

- File intake, validation and rejection
- Job queueing, progress reporting and timeout handling
- File retention and automatic deletion
- Rate limiting and abuse prevention
- User account registration and authentication
- Organization accounts, seat management and federated authentication
- Subscription management, metered billing and entitlement enforcement
- Advertising placement
- Search engine discovery and static content delivery
- Product analytics and operational observability

### 2.3 User Characteristics

| Class | Description | Technical skill | Expected share |
| --- | --- | --- | --- |
| Anonymous visitor | Arrives from a search engine to perform one operation, then leaves. Predominantly mobile, predominantly South and Southeast Asian, frequently on a constrained connection | Low | \~97% |
| Registered free user | Has created an account for higher limits or to trial the AI tier | Low to moderate | \~2% |
| Subscriber | Pays monthly or annually for AI tier access and removal of limits | Low to moderate | <1% |
| Enterprise administrator | Manages an organization account: seats, access policy, billing, usage reporting | Moderate | Small absolute number |
| API consumer | A developer integrating the programmatic interface into their own system. Interacts with documentation and error responses, never with the user interface | High | Small absolute number |
| Internal operator | Monitors queue health, abuse signals, revenue and analytics | High | Internal |

The anonymous visitor is the design target for Phases 1 and 2. The system shall not require registration, installation, or any instruction to complete a Phase 1 or Phase 2 operation.

The API consumer is the design target for the programmatic interface, and has opposite needs: predictable contracts, explicit versioning, and machine-readable errors rather than plain-language ones.

### 2.4 Constraints

| ID | Constraint |
| --- | --- |
| CON-01 | No metered third-party service shall be used by any Phase 1 or Phase 2 tool. Per-operation external cost for free tools shall be zero |
| CON-02 | Any operation technically capable of browser execution shall execute on the client, not the server |
| CON-03 | No component under a network-copyleft licence shall be incorporated unless a commercial licence is obtained |
| CON-04 | Server capacity is bounded at 4–6 concurrent document conversions per 8GB of host memory |
| CON-05 | Every tool route shall carry substantive explanatory content to satisfy advertising network content policy |
| CON-06 | Subscription payments shall be collected via a Merchant of Record; direct card acquiring is not available to the organization |
| CON-07 | The interface shall be usable on a 360px viewport over a 3G connection |
| CON-08 | Uploaded files shall not be retained beyond the operation |
| CON-09 | The programmatic interface shall be versioned, and a published version shall not change incompatibly once released |

### 2.5 Assumptions and Dependencies

| ID | Assumption or dependency | Risk if invalid |
| --- | --- | --- |
| ASM-01 | Target browsers provide a WebAssembly runtime, background worker threads, canvas rasterization and the File API | Client-side architecture fails; fallback to server processing required, invalidating CON-01 and CON-02 |
| ASM-02 | Client devices have sufficient memory for in-browser processing of files up to 100MB | Large-file operations fail on low-end mobile; a server fallback path becomes mandatory |
| ASM-03 | Advertising network approval is granted | Primary revenue model for Phases 1 and 2 is unavailable |
| ASM-04 | Merchant of Record account approval is granted | Phase 3 cannot be monetized |
| ASM-05 | An open-source conversion engine achieves output quality acceptable to users for PDF-to-Office conversion | The highest-demand operation in the product is served by a tool users reject |
| ASM-06 | Organization-owned server bandwidth is unmetered or generously bounded | Phase 2 acquires a variable cost not accounted for |
| ASM-07 | Enterprise demand exists at a price that covers the metered model-provider cost | The programmatic and organization features are built without a market |

ASM-02 and ASM-05 are the two that most warrant early validation. Both should be tested with real files on a low-end Android device before Phase 1 implementation begins.

## 3. Specific Requirements

### 3.1 External Interface Requirements

#### 3.1.1 User Interfaces

| ID | Requirement | Pri |
| --- | --- | --- |
| UI-01 | Each tool shall occupy a dedicated route presenting a single primary action | M |
| UI-02 | File intake shall accept drag-and-drop, file picker selection, and paste from clipboard | M |
| UI-03 | Scan to PDF shall additionally accept device camera capture | M |
| UI-04 | Operations exceeding 1 second shall display determinate progress where progress is measurable, indeterminate otherwise | M |
| UI-05 | Results shall be downloadable individually and, where multiple, as a ZIP archive | M |
| UI-06 | The interface shall be responsive from 360px to 1920px viewport width | M |
| UI-07 | The interface shall conform to WCAG 2.1 Level AA | S |
| UI-08 | Advertising slots shall occupy reserved fixed dimensions to prevent layout shift | M |
| UI-09 | Client-side tools shall display a persistent indicator that the file is not uploaded | M |
| UI-10 | Error states shall state the cause and the corrective action in plain language, without technical codes | M |
| UI-11 | The interface shall support English at launch, with string externalization permitting Urdu addition without code change | S |

#### 3.1.2 Hardware Interfaces

| ID | Requirement | Pri |
| --- | --- | --- |
| HW-01 | The system shall access the device camera via getUserMedia for Scan to PDF, and shall degrade to file upload where unavailable or denied | M |
| HW-02 | Client-side tools shall operate within 512MB of browser heap for files up to 50MB | M |
| HW-03 | The system shall detect insufficient client memory and offer the server path, where one exists, rather than failing silently | S |

#### 3.1.3 Software Interfaces

The system depends on the following classes of external software capability. Specific components are not prescribed; see Appendix C.

| Capability | Type | Purpose |
| --- | --- | --- |
| WebAssembly runtime | Browser platform | Execution of compiled document-processing modules on the client |
| Background worker threads | Browser platform | Off-main-thread processing, required by PR-12 |
| Canvas rasterization | Browser platform | Page rendering for image export, redaction and compression |
| File and Blob handling | Browser platform | Client-side intake and result delivery |
| Media capture | Browser platform | Camera input for document scanning |
| Office document conversion engine | Server-side executable | Conversion between PDF and word-processing, spreadsheet and presentation formats |
| PDF structural toolkit | Server-side executable or module | Encryption, decryption and structural repair |
| Optical character recognition engine | Server-side executable or module | Text recognition in scanned documents |
| Headless browser engine | Server-side executable | HTML-to-PDF rendering |
| Large language model service | HTTPS interface | AI tier operations; metered |
| Advertising network | Client-side script | Display advertising |
| Merchant of Record | HTTPS interface and webhook | Subscription lifecycle events |
| Federated identity provider | SAML or OIDC | Enterprise single sign-on |

Each server-side capability shall be accessed through an internal abstraction permitting substitution of the underlying component, per MNT-03.

#### 3.1.4 Communications Interfaces

| ID | Requirement | Pri |
| --- | --- | --- |
| CI-01 | All traffic shall use HTTPS with TLS 1.2 minimum; TLS 1.3 preferred | M |
| CI-02 | Server operations shall expose a JSON interface over HTTP | M |
| CI-03 | File upload shall use streaming multipart encoding, not full buffering in memory | M |
| CI-04 | Job status shall be retrievable by polling; a server-push mechanism may be substituted | S |
| CI-05 | Merchant of Record webhooks shall be signature-verified before processing | M |
| CI-06 | The programmatic interface shall carry its major version in the request path | M |
| CI-07 | The programmatic interface shall publish a machine-readable interface description | S |
| CI-08 | Programmatic responses shall return a stable machine-readable error code alongside any human-readable message | M |
| CI-09 | The programmatic interface shall support asynchronous job submission with callback notification for operations exceeding 10 seconds | S |

### 3.2 Functional Requirements

#### 3.2.1 Client-side processing (FR-100)

All requirements in this subsection are subject to FR-100.

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-100 | Tools in this subsection shall perform all file processing within the browser. No file content shall be transmitted to any server | M |
| FR-101 | Merge PDF: combine two or more PDFs into one, with user-defined ordering by drag | M |
| FR-102 | Split PDF: divide a PDF by page range, by fixed interval, or at bookmarks | M |
| FR-103 | Remove pages: delete user-selected pages | M |
| FR-104 | Extract pages: output selected pages as a single PDF or as separate files | M |
| FR-105 | Organize pages: reorder via a drag-and-drop thumbnail grid | M |
| FR-106 | Rotate PDF: rotate selected or all pages in 90-degree increments | M |
| FR-107 | Crop PDF: apply a visually defined crop box to selected or all pages | S |
| FR-108 | Add page numbers: configurable position, starting value and format | M |
| FR-109 | Add watermark: text or image, with configurable opacity, rotation, scale and tiling | M |
| FR-110 | Add header and footer: configurable text with page-number and date tokens | C |
| FR-111 | JPG to PDF: convert one or more images, with configurable page size, orientation and margin | M |
| FR-112 | PDF to JPG: render each page to JPEG at user-selected resolution | M |
| FR-113 | PDF to PNG: as FR-112, with PNG output, on a distinct route | S |
| FR-114 | Extract images: recover embedded raster images and deliver as a ZIP archive | S |
| FR-115 | Compress PDF: reduce file size at three user-selectable quality levels, reporting original and resulting size. The method is unconstrained, subject to CON-03 | M |
| FR-116 | Protect PDF: apply AES-256 encryption with user and owner passwords and permission flags | M |
| FR-117 | Unlock PDF: remove encryption from a document for which the user supplies the correct password. The system shall not attempt password recovery or cracking | M |
| FR-118 | Sign PDF: place a signature drawn on canvas, typed, or uploaded as an image, at a user-positioned location | M |
| FR-119 | Fill forms: detect AcroForm fields, accept input, and write values to the document | S |
| FR-120 | Flatten PDF: render form fields and annotations into static page content | S |
| FR-121 | Edit metadata: read and write title, author, subject and keywords; provide a strip-all action | C |
| FR-122 | Redact PDF: permanently remove content in user-selected regions such that it is unrecoverable from the output. Overlay-only redaction shall not be implemented | M |
| FR-123 | PDF to text: extract the text layer as plain text | S |
| FR-124 | PDF to Markdown: extract text with heading and list structure inferred | C |
| FR-125 | Compare PDF: display two documents side by side with textual differences highlighted | C |
| FR-126 | Scan to PDF: capture images from the device camera, apply edge detection and deskew, and assemble into a PDF | S |

**FR-122 is safety-critical.** A redaction tool that draws an opaque rectangle over text leaves that text recoverable by copy-paste or text extraction. Users will redact identity documents and contracts with this tool. Acceptance testing shall confirm that redacted content is absent from the output text layer.

#### 3.2.2 Server-side conversion (FR-200)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-200 | Tools in this subsection shall process on the server. The interface shall disclose that the file is uploaded | M |
| FR-201 | PDF to Word: convert to .docx preserving text, basic formatting and image placement | M |
| FR-202 | Word to PDF: accept .docx, .doc, .odt, .rtf and .txt | M |
| FR-203 | PDF to Excel: extract tabular regions to .xlsx. The interface shall state that accuracy depends on source structure | S |
| FR-204 | Excel to PDF: accept .xlsx, .xls, .ods and .csv | M |
| FR-205 | PDF to PowerPoint: convert to .pptx, one slide per page | S |
| FR-206 | PowerPoint to PDF: accept .pptx, .ppt and .odp | M |
| FR-207 | HTML to PDF: render from a supplied URL or pasted HTML | S |
| FR-208 | OCR PDF: recognize text in scanned documents and write a searchable text layer. English and Urdu recognition at minimum | M |
| FR-209 | PDF to PDF/A: convert to an archival-conformant document per ISO 19005. Conditional on the licensing decision recorded in Section 3.6.1 | C |
| FR-210 | Repair PDF: rebuild damaged cross-reference tables and recover readable content | C |

#### Job lifecycle (FR-220)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-220 | The system shall validate uploaded file type by content inspection, not by extension or declared MIME type | M |
| FR-221 | The system shall reject anonymous uploads exceeding 25MB with a clear message stating the limit | M |
| FR-222 | Conversion jobs shall be queued, with the client issued a job identifier and able to poll status | M |
| FR-223 | A job exceeding 120 seconds of wall-clock execution shall be terminated and its process reaped | M |
| FR-224 | The system shall report queue position or estimated wait when queue depth exceeds available workers | S |
| FR-225 | Uploaded files and generated outputs shall be deleted no later than 30 minutes after job completion, and immediately after successful download | M |
| FR-226 | Deletion shall be enforced by a scheduled sweep independent of job completion, so that failed and abandoned jobs are also cleared | M |
| FR-227 | Each conversion job shall execute in an isolated process with no network access and reduced privileges | M |
| FR-228 | The system shall enforce a per-IP daily conversion quota, configurable without redeployment | M |
| FR-229 | The system shall present a bot challenge on the conversion endpoint when request rate from a source exceeds a configured threshold | M |
| FR-230 | Output download URLs shall be unguessable and single-use | M |

FR-227 addresses a material risk. Document conversion engines and PDF parsers process untrusted input and have a documented history of memory-safety vulnerabilities permitting remote code execution. Per-job isolation with no network egress is the control; it is not optional hardening.

#### 3.2.3 AI tier (FR-300)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-300 | AI tier operations shall require an authenticated account with a valid entitlement | M |
| FR-301 | Text shall be extracted client-side and only extracted text transmitted to the LLM provider. Source files shall not be transmitted | M |
| FR-302 | AI Summarizer: produce a whole-document or per-section summary | M |
| FR-303 | Chat with PDF: answer user questions against an uploaded document, with responses grounded in document content | M |
| FR-304 | Translate PDF: translate document text, preserving paragraph structure. Urdu and Arabic shall be supported | S |
| FR-305 | Extract tables to Excel: identify tabular content and output .xlsx | S |
| FR-306 | Extract key data: return user-specified named fields from invoices, contracts and forms | C |
| FR-307 | Usage shall be metered per page or per token, not per document, and recorded against the account | M |
| FR-308 | The system shall halt an operation and notify the user when the account’s metered allowance is exhausted | M |
| FR-309 | Model selection shall be configurable per operation without redeployment | S |

#### 3.2.4 Accounts and subscriptions (FR-400)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-400 | Users shall register with email and password, or via a federated identity provider | M |
| FR-401 | Email addresses shall be verified before AI tier access is granted | M |
| FR-402 | Passwords shall be stored using a memory-hard hashing function with a per-user salt | M |
| FR-403 | The system shall support password reset via a time-limited single-use token | M |
| FR-404 | Subscription state shall be maintained from Merchant of Record webhook events, not from client assertions | M |
| FR-405 | The system shall offer a time- or volume-limited free trial of the AI tier | S |
| FR-406 | Users shall be able to cancel a subscription without contacting support, retaining access to the end of the paid period | M |
| FR-407 | Users shall be able to delete their account and all associated data | M |

#### 3.2.5 Monetization and discovery (FR-500)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-500 | Each tool route shall be statically pre-rendered and indexable without JavaScript execution | M |
| FR-501 | WebAssembly modules shall load on user interaction, not on page load | M |
| FR-502 | Each tool route shall carry unique explanatory content of substance sufficient to satisfy advertising network content policy | M |
| FR-503 | Each tool route shall define title, meta description, canonical URL and structured data | M |
| FR-504 | Advertising shall be limited to a maximum of two units per tool route | S |
| FR-505 | Advertising shall not be placed within or adjacent to the primary action control, nor in any position where accidental interaction is likely | M |
| FR-506 | Advertising shall be suppressed for authenticated subscribers | S |
| FR-507 | The system shall record per-tool usage counts to inform prioritization | S |

FR-505 is a policy requirement, not a design preference. Ad placement adjacent to action controls generates invalid clicks and is a common cause of advertising account termination.

#### 3.2.6 Programmatic interface (FR-600)

The programmatic interface exposes processing operations to enterprise customers for direct integration. It is a distinct product surface from the web interface and is specified independently of it.

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-600 | The system shall expose document processing operations through an authenticated programmatic interface | M |
| FR-601 | Every operation available in FR-200 and FR-300 shall be available programmatically. Client-side operations in FR-100 shall be available programmatically through a server-side equivalent | M |
| FR-602 | Requests shall be authenticated by API key. Keys shall be issuable, revocable and rotatable by an organization administrator without support intervention | M |
| FR-603 | Each key shall carry an independent rate limit and quota | M |
| FR-604 | The system shall support asynchronous submission, returning a job identifier, with completion signalled by callback to a customer-supplied endpoint | S |
| FR-605 | Callback delivery shall be retried on failure with exponential backoff, and failures shall be visible to the administrator | S |
| FR-606 | Usage shall be recorded per key and per operation, and exposed to the administrator in near real time | M |
| FR-607 | The interface shall be versioned per CON-09. A deprecated version shall remain available for a published minimum period after its successor is released | M |
| FR-608 | Interface documentation shall be published, versioned alongside the interface, and include executable examples | M |
| FR-609 | A sandbox environment shall be available for integration testing without consuming paid quota | S |
| FR-610 | Files submitted programmatically shall be subject to the retention limits in FR-225 and FR-226 | M |

#### 3.2.7 Organization accounts (FR-650)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-650 | The system shall support organization accounts containing multiple user accounts | M |
| FR-651 | An organization administrator shall be able to invite, suspend and remove members | M |
| FR-652 | The system shall enforce role-based access control with at least the roles administrator, member and billing contact | M |
| FR-653 | The system shall support federated authentication via SAML 2.0 or OpenID Connect, configurable per organization | S |
| FR-654 | Where federated authentication is enabled, an organization administrator shall be able to require it for all members | S |
| FR-655 | Entitlements and quota shall be held at the organization level and consumed by its members | M |
| FR-656 | Usage shall be reportable per member and per operation, and exportable | S |
| FR-657 | An organization administrator shall be able to set a retention policy stricter than the system default, but not more permissive | S |
| FR-658 | Administrative actions shall be recorded in an audit log visible to the organization administrator and retained for at least 12 months | S |

#### 3.2.8 Service levels (FR-680)

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-680 | A service level agreement shall be published for enterprise customers, stating availability commitment, support response times and remedy | M |
| FR-681 | The committed availability shall not exceed the measured availability of the underlying tier, per AVL-02 | M |
| FR-682 | The system shall measure and publish availability against the committed figure | S |
| FR-683 | Enterprise support requests shall be routed to a tracked queue separate from general enquiries | S |

FR-681 is a control, not a formality. An SLA committing to availability the infrastructure cannot deliver creates a contractual liability that no amount of engineering effort resolves after the fact. The committed figure must be set from measured performance, after Phase 2 has been running long enough to produce it.

#### 3.2.9 Analytics (FR-700)

Analytics requirements are stated here as product functionality. Operational observability is specified separately in Section 3.6.4; the two serve different audiences and have different retention and privacy characteristics.

##### Product analytics

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-700 | The system shall record, per tool, the count of operations started, completed and failed | M |
| FR-701 | The system shall record operation duration distribution per tool, reported at median, 95th and 99th percentile | M |
| FR-702 | The system shall record input file size distribution per tool, in size bands rather than exact values | S |
| FR-703 | The system shall record the failure reason for failed operations, classified into a fixed taxonomy | M |
| FR-704 | The system shall record device class, browser family and connection class, derived at collection time and not stored in raw form | S |
| FR-705 | The system shall record traffic source at the level of channel and landing route | M |
| FR-706 | The system shall record navigation between tools within a session, to identify which tools are used together | S |
| FR-707 | The system shall record Core Web Vitals from real users, segmented by route and device class | S |

##### Conversion and revenue analytics

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-710 | The system shall record the funnel from tool use, through registration, trial start, and paid conversion | M |
| FR-711 | The system shall attribute paid conversions to the first tool route of the session in which they originated | S |
| FR-712 | The system shall record advertising revenue per route, enabling revenue per operation to be derived | M |
| FR-713 | The system shall record subscription lifecycle events including trial start, conversion, renewal, downgrade and cancellation | M |
| FR-714 | The system shall record metered AI tier cost per account, enabling gross margin per account to be derived | M |
| FR-715 | The system shall record quota exhaustion events, distinguishing free-tier limits from paid-tier limits | S |

##### Analytics constraints

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-720 | Analytics shall not record file names, file content, document metadata or any text extracted from a document | M |
| FR-721 | Analytics collection shall not block or delay any processing operation | M |
| FR-722 | Analytics shall function without third-party cookies | S |
| FR-723 | Where consent is required by the user’s jurisdiction, analytics beyond strictly necessary measurement shall be withheld pending consent | M |
| FR-724 | Analytics identifiers shall not be linkable to a natural person for anonymous users | M |
| FR-725 | Raw event data shall be retained no longer than 14 months; aggregates may be retained indefinitely | S |

FR-714 deserves attention. The AI tier is the only part of the product with a per-use external cost, so margin per account is the figure that determines whether its pricing is viable. If it is not measured from the first paying account, the tier can run at a loss indefinitely without that being visible in revenue figures alone.

FR-712 serves the same purpose for the free tiers. Revenue per operation, compared against the server cost per operation, is what establishes whether any given server-side tool is worth continuing to offer without limits.

#### 3.2.10 Output integrity (FR-800)

Requirements in this subsection apply to every tool in every tier.

| ID | Requirement | Pri |
| --- | --- | --- |
| FR-800 | An operation shall preserve the document metadata of its input, except where altering that metadata is the operation the user requested. Document metadata means the document information dictionary and any XMP packet, at document and at page level | M |
| FR-801 | No operation shall record in its output the identity of the software, library or service that performed it, except where a format standard requires that identification (FR-209) | M |
| FR-802 | No operation shall write, replace or refresh a date in document metadata. The strip-all action of FR-121 may remove dates; no operation shall add one | M |

FR-800 originates from an implementation defect rather than from analysis, and is stated because the defect was not a breach of anything. A processing component that writes its own provenance into output is the normal case rather than the exceptional one, in every tier: the same default exists in the document-conversion and rasterization engines named in Appendix C. A requirement that mentioned only the client tier would reproduce the original error, which was fixing the loading path and leaving the creation path untouched.

FR-801 is a product position and not a format one. ISO 32000-1 permits `/Producer` to name the application that produced a document, and most software fills it in. The product's principal differentiator, stated per tool under DP-02, is that the document does not leave the user's device; a document that arrives at its destination naming the toolchain that touched it discloses to the recipient something the product undertook not to disclose even to the operator. The exception for FR-209 is necessary rather than conceded: ISO 19005 requires a conforming archival document to identify its producer, so an archival conversion that withheld it would not conform to the standard the requirement exists to meet.

FR-802 resolves an ambiguity FR-800 leaves open, which is why it is stated separately. A modification date refreshed by an operation that did modify the document can be argued to be correct, and under FR-800 alone that argument would be available. It is refused on the asymmetry: a stale modification date misleads nobody who knows when they edited their own document, while a destroyed one cannot be recovered from the output by anyone. The same reasoning forbids supplying a creation date to a document that has none — the document was not created at the moment it was processed, and a date invented by this system is a false statement about a document the user will send to somebody else.

Verification requires, per tool, evidence from the tool's own output that it carries no metadata its input did not. Evidence read from the object graph rather than from the serialized bytes: metadata is written inside compressed object streams in every current producer, so a textual search of an output file reports absence whether or not the entry is there, and constitutes no evidence either way.

### 3.3 Performance Requirements

Measurements are taken on a mid-range Android device over a simulated 3G connection unless stated otherwise, reflecting the dominant user profile identified in Section 2.3.

| ID | Requirement | Target | Pri |
| --- | --- | --- | --- |
| PR-01 | Largest Contentful Paint on a tool route | < 2.5s | M |
| PR-02 | Cumulative Layout Shift on a tool route | < 0.1 | M |
| PR-03 | Initial page transfer size, excluding advertising and WASM | < 150KB | S |
| PR-04 | WebAssembly module load and initialization, first use | < 3s | M |
| PR-05 | WebAssembly module load, cached | < 500ms | M |
| PR-06 | Merge of 10 files totalling 50MB, client-side | < 5s | S |
| PR-07 | Compression of a 20MB PDF, client-side | < 15s | S |
| PR-08 | Server conversion of a document up to 25MB, 95th percentile | < 30s | M |
| PR-09 | Server conversion of a document up to 25MB, 99th percentile | < 120s, then terminated per FR-223 | M |
| PR-10 | Concurrent server conversions sustained on an 8GB host | 4–6 | M |
| PR-11 | Queue rejection threshold, beyond which users are asked to retry | 50 pending jobs | S |
| PR-12 | Interface responsiveness during client-side processing | No main-thread block exceeding 50ms | M |

PR-12 requires that all client-side processing occur in a Web Worker. A WASM operation on the main thread freezes the interface and, on mobile, triggers the browser’s unresponsive-page prompt.

Capacity planning note: at 5–10MB per server operation round trip, 100,000 monthly conversions generate approximately 1TB of egress. This figure should be checked against the hosting arrangement before Phase 2 launch.

### 3.4 Design Constraints

| ID | Constraint | Origin |
| --- | --- | --- |
| DC-01 | Tool routes shall be served as pre-rendered documents, complete without client-side script execution | FR-500, PR-01 |
| DC-02 | Tool routes shall be flat at the domain root, not nested under a category path | Search keyword matching |
| DC-03 | The system shall occupy a single domain with a single advertising property | Link equity consolidation |
| DC-04 | The product shall be branded MisterPDF. Expansion beyond PDF-centric tooling requires a separate brand or domain | Product strategy |
| DC-05 | No component under a network-copyleft licence shall be incorporated without a commercial licence | CON-03 |
| DC-06 | Client-side processing shall execute outside the main browser thread | PR-12 |
| DC-07 | Server workers shall be stateless, permitting horizontal addition without shared state | PR-10 |
| DC-08 | No file content shall be written to persistent storage at any tier | CON-08, privacy claim |
| DC-09 | Rate limits, quotas, model selection and retention periods shall be runtime-configurable | FR-228, FR-309, FR-657 |
| DC-10 | Processing engines shall sit behind an internal abstraction, so that a component may be replaced without changes to calling code | CON-03, MNT-03 |

DC-10 exists because of CON-03. If the licensing position on any processing engine changes, or a commercial licence is declined, the affected engine must be replaceable without a rewrite. This is the architectural hedge against the open issue recorded as OI-01.

DC-04 records a deliberate reversal. An earlier draft required a format-neutral domain to preserve expansion room. That was weighed against the evidence that every established competitor — iLovePDF, Smallpdf, PDF24, PDFCandy — carries the format in its name, and that immediate comprehension matters more for a mass-market utility than long-term flexibility. The accepted consequence is that image and AI tooling beyond the PDF scope will require a second brand or domain, as iLovePDF did with iLoveIMG.

### 3.5 Software System Attributes

#### 3.5.1 Reliability

| ID | Requirement | Pri |
| --- | --- | --- |
| REL-01 | A failure in one conversion job shall not affect other concurrent jobs | M |
| REL-02 | Worker process failure shall be detected and the worker replaced automatically | M |
| REL-03 | A client-side operation that exhausts browser memory shall fail with an explanatory message, not a blank page or silent termination | M |
| REL-04 | Advertising network or LLM provider unavailability shall not prevent any Phase 1 or Phase 2 tool from functioning | M |

#### 3.5.2 Availability

| ID | Requirement | Target | Pri |
| --- | --- | --- | --- |
| AVL-01 | Static tool routes, monthly uptime | 99.9% | M |
| AVL-02 | Server conversion tier, monthly uptime | 99.5% | S |
| AVL-03 | Phase 1 tool availability during server outage | Full | M |

AVL-03 is an architectural consequence worth stating explicitly: because Phase 1 tools execute client-side and are served as pre-rendered static assets, 26 of the 41 tools remain fully operational if the application server is unavailable.

#### 3.5.3 Security

| ID | Requirement | Pri |
| --- | --- | --- |
| SEC-01 | All traffic shall be served over TLS, with HTTP requests redirected | M |
| SEC-02 | Conversion jobs shall run in isolated execution contexts with no network egress and least-privilege accounts | M |
| SEC-03 | File type shall be validated by content inspection before processing | M |
| SEC-04 | The system shall enforce limits on decompressed size and nesting depth to resist archive and PDF bomb attacks | M |
| SEC-05 | XML parsing in any ingestion path shall disable external entity resolution | M |
| SEC-06 | HTML to PDF rendering shall block requests to private address ranges and link-local addresses | M |
| SEC-07 | Content Security Policy shall be enforced, with advertising origins explicitly allowlisted | S |
| SEC-08 | Output download URLs shall carry at least 128 bits of entropy and expire | M |
| SEC-09 | Authentication sessions shall use HttpOnly, Secure, SameSite cookies | M |
| SEC-10 | Dependency vulnerability scanning shall run in continuous integration and block on critical findings | S |
| SEC-11 | No file content shall appear in application logs | M |

SEC-06 addresses server-side request forgery. An unrestricted HTML-to-PDF tool that accepts a URL will be used to reach internal services and cloud metadata endpoints. This has been the breach vector in comparable products, and the mitigation must be an allowlist of permitted destinations rather than a blocklist of forbidden ones.

#### 3.5.4 Maintainability

| ID | Requirement | Pri |
| --- | --- | --- |
| MNT-01 | Each tool shall be implemented as an independent module sharing common intake, progress and download components | M |
| MNT-02 | Adding a tool shall not require modification of existing tool modules | S |
| MNT-03 | Processing engines shall be accessed through an abstraction layer permitting substitution, per DC-10 | S |
| MNT-04 | User-facing strings shall be externalized from code | S |

#### 3.5.5 Portability

| ID | Requirement | Pri |
| --- | --- | --- |
| POR-01 | The client shall support current and prior major versions of Chrome, Firefox, Safari and Edge, on desktop and mobile | M |
| POR-02 | Unsupported browsers shall receive an explanatory message, not a broken interface | M |
| POR-03 | Server components shall be deployable to a different host or provider without code change | M |

### 3.6 Other Requirements

#### 3.6.1 Licensing compliance

| ID | Requirement | Pri |
| --- | --- | --- |
| LIC-01 | A register of every third-party component, its licence and its obligations shall be maintained and reviewed before each release | M |
| LIC-02 | Components under permissive licences may be used, with attribution where required | M |
| LIC-03 | No component under a network-copyleft licence shall be incorporated unless a commercial licence has been obtained and recorded | M |
| LIC-04 | Where LIC-03 excludes a preferred engine, the substitute path shall be used and the resulting functional limitation recorded against the affected requirement | M |
| LIC-05 | Licence compliance shall be verified automatically in the build pipeline, failing the build on an unapproved licence class | S |

The licensing position requires a decision before implementation begins. Several of the strongest open-source engines for PDF compression and archival conversion are distributed under the GNU Affero General Public License. Incorporating a network-copyleft component into a publicly accessible service can oblige the operator to publish its own source code, or to purchase a commercial licence from the rights holder.

Three options were identified: purchase a commercial licence, substitute an alternatively licensed engine, or publish the source. Substitution is the working assumption, and DC-10 exists so that the decision can be reversed later without architectural rework. Candidate components and their licences are listed in Appendix C.

This document records an engineering position, not legal advice. The position should be confirmed with qualified counsel before launch.

#### 3.6.2 Data protection and retention

| ID | Requirement | Pri |
| --- | --- | --- |
| DP-01 | Uploaded files shall be retained only for the duration of the operation, subject to the 30-minute ceiling in FR-225 | M |
| DP-02 | A privacy policy shall state, per tool, whether processing occurs on the client or the server | M |
| DP-03 | Account data shall be exportable and deletable on user request | M |
| DP-04 | Analytics shall not record file names, file content or document metadata | M |
| DP-05 | Where traffic from the European Union is material, a lawful basis for processing and a cookie consent mechanism shall be implemented | S |

DP-02 matters commercially as well as legally. The client-side claim is the product’s principal differentiator and must be stated precisely, because it is true for 26 tools and false for 10.

#### 3.6.3 Legal and policy

| ID | Requirement | Pri |
| --- | --- | --- |
| LEG-01 | Terms of service and an acceptable use policy shall be published before launch | M |
| LEG-02 | A notice-and-takedown process shall be defined and published | S |
| LEG-03 | Tool copy shall not describe any function in terms that imply circumvention of access controls or copyright protection | M |
| LEG-04 | Unlock PDF (FR-117) shall state that the user must supply the document password and must be authorized to remove protection | M |

#### 3.6.4 Logging and observability

| ID | Requirement | Pri |
| --- | --- | --- |
| LOG-01 | Per-tool invocation counts, success rate and duration shall be recorded | M |
| LOG-02 | Queue depth, worker utilization and job termination counts shall be observable in real time | M |
| LOG-03 | Errors shall be captured with sufficient context to reproduce, excluding file content per SEC-11 | M |
| LOG-04 | Alerting shall fire on sustained queue saturation, elevated job failure rate and worker crash loops | S |

## Appendix A — Traceability

Requirement groups and the delivery phase in which each is implemented.

| Requirement group | Identifiers | Phase |
| --- | --- | --- |
| Client-side processing | FR-100 to FR-126 | 1 |
| Discovery and monetization | FR-500 to FR-507 | 1 |
| Server-side conversion | FR-200 to FR-210 | 2 |
| Job lifecycle | FR-220 to FR-230 | 2 |
| AI tier | FR-300 to FR-309 | 3 |
| Accounts and subscriptions | FR-400 to FR-407 | 3 |
| Programmatic interface | FR-600 to FR-610 | 3 |
| Organization accounts | FR-650 to FR-658 | 3 |
| Service levels | FR-680 to FR-683 | 3 |
| Analytics | FR-700 to FR-725 | 1 onward, extended per phase |
| Output integrity | FR-800 to FR-802 | 1 onward, applicable to every tier |

Analytics requirements are listed against Phase 1 because measurement must exist from first launch. The conversion and revenue subset (FR-710 to FR-715) becomes applicable as the relevant revenue surface is introduced.

Regionally specific document preparation tools, discussed during scoping, are excluded from this version and carry no identifiers. If approved later they extend the FR-100 series, as all would reuse client-side processing.

## Appendix B — Open Issues

| ID | Issue | Owner | Needed by |
| --- | --- | --- | --- |
| OI-01 | Licensing decision per Section 3.6.1. Determines FR-115 and FR-209 | Project owner | Before Phase 1 implementation |
| OI-02 | CLOSED 26 Dec 2026 — product branded MisterPDF. Domain registration and trademark clearance still to be confirmed | Project owner | Before Phase 1 implementation |
| OI-03 | Validation of ASM-02: in-browser processing limits on a low-end mobile device | Engineering | Before Phase 1 implementation |
| OI-04 | Validation of ASM-05: conversion output quality against representative documents | Engineering | Before Phase 2 implementation |
| OI-05 | Server bandwidth terms confirmation, per the note in Section 3.3 | Project owner | Before Phase 2 launch |
| OI-06 | Merchant of Record selection and account approval | Project owner | Before Phase 3 |
| OI-07 | Subscription pricing and metered allowance levels, affecting FR-307 and FR-308 | Project owner | Before Phase 3 |
| OI-08 | Programmatic interface pricing model: per operation, per volume tier, or committed capacity | Project owner | Before Phase 3 |
| OI-09 | Committed availability figure for FR-680, to be set from measured data per FR-681 | Project owner | After Phase 2 has operated for one quarter |
| OI-10 | Validation of ASM-07: evidence of enterprise demand before the programmatic interface is built | Project owner | Before Phase 3 |
| OI-11 | Whether a document assembled by rebuilding shall inherit the metadata of its source, and of which source where there are several. Affects FR-101 to FR-105. Current behaviour is that such a document carries none | Project owner | Before Phase 1 launch |

OI-01, OI-03 and OI-04 can invalidate architectural decisions already recorded in this document and should be closed first. OI-10 should be closed before any Phase 3 enterprise work begins, since FR-600 to FR-683 represent substantial effort predicated on an unvalidated assumption.

OI-11 is unlike the others and the difference is worth stating. Every other open issue blocks something not yet built; this one describes behaviour that is already implemented and will reach users whichever way it is decided, because a tool that rebuilds a document either carries its metadata forward or does not. Deciding it after launch changes the output of tools people are already using, which is why it is needed by launch rather than by implementation. It is not a defect under FR-800, which governs metadata an operation alters rather than metadata it declines to carry forward.

## Appendix C — Candidate Components

Informative only. This appendix records components evaluated during scoping. Nothing here is normative, and any component meeting the requirements in Section 3 may be substituted without amending this specification, per Section 1.6 and DC-10.

| Capability | Candidate | Licence | Note |
| --- | --- | --- | --- |
| PDF structure and page operations | pdf-lib | MIT | Covers the majority of FR-100 |
| PDF rendering and text extraction | pdf.js | Apache-2.0 | FR-112 to FR-114, FR-123 |
| PDF encryption and repair | qpdf | Apache-2.0 | FR-116, FR-117, FR-210 |
| Optical character recognition | Tesseract | Apache-2.0 | FR-208 |
| Office document conversion | LibreOffice headless | MPL-2.0 | FR-201 to FR-206 |
| HTML rendering | Headless Chromium via an automation library | Apache-2.0 | FR-207 |
| PDF compression, archival conversion | Ghostscript | AGPL-3.0 | **Excluded under LIC-03** unless a commercial licence is obtained |
| PDF rendering, redaction | MuPDF | AGPL-3.0 | **Excluded under LIC-03** unless a commercial licence is obtained |

The two excluded candidates are the subject of OI-01. Both are technically strong and would simplify FR-115 and FR-209; neither is usable in a public service under the current licensing position.

### Browser-side execution

FR-100 requires client-side processing. At the time of writing, in-browser execution of a full office-document conversion engine was evaluated and rejected: reported binary sizes range from roughly 47MB optimized to around 150MB stripped, with initialization in the order of 10 to 15 seconds and 200 to 300MB of memory for a single conversion. Against the user profile in Section 2.3, this is not viable, which is why FR-201 to FR-206 are specified as server-side.

This constraint should be re-evaluated periodically. If browser-side office conversion becomes practical, the highest-demand operations in the product move from the server tier to the client tier, removing their marginal cost entirely.
