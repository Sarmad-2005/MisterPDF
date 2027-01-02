# MisterPDF.
#
# `make verify` is the gate. It runs typecheck, lint, build, test and licence in that
# order, and it is what CI runs on every push and pull request. If it passes locally it
# passes in CI; there is no second, stricter pipeline.
#
# `build` is in the gate for one test: `apps/web/src/bundle.test.ts` reads `dist` to check
# that qpdf is fetched on interaction rather than shipped in a page bundle (FR-501). Source
# cannot answer that question — a bundler is free to hoist a dynamic import — and the test
# will not build for itself, because spawning a process outside `packages/engines` is INV-2.
# The build takes about a second.

# pnpm if it is on PATH, otherwise through corepack, which ships with Node.
PNPM := $(shell command -v pnpm >/dev/null 2>&1 && echo pnpm || echo corepack pnpm)

.DEFAULT_GOAL := help
.PHONY: help install dev build test lint typecheck licence licence-register verify clean

help: ## Show the available targets
	@grep -hE '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

install: ## Install workspace dependencies from the lockfile
	$(PNPM) install

dev: ## Run every workspace that defines a dev script
	$(PNPM) run dev

build: ## Build every workspace that defines a build script
	$(PNPM) run build

# The suites run with the machine kept out of idle sleep, where it can be: `caffeinate -i`
# on macOS, nothing elsewhere (CI runs on Linux). The container suites hold real jobs to their
# real 120-second deadline (FR-223), and a laptop that idle-sleeps mid-run freezes the job's
# container and the test's clock together. On 2 January 2027 that failed two gate runs: a
# 48-second sleep during the 60-page PDF to Word job, and a 207-second one during a 2-page job
# that takes seven. Closing the lid still sleeps; only idle sleep is held off.
KEEP_AWAKE := $(shell command -v caffeinate >/dev/null 2>&1 && echo caffeinate -i)

test: ## Run the test suites
	$(KEEP_AWAKE) $(PNPM) run test

lint: ## ESLint, the dependency-cruiser graph rules (INV-1 to INV-3) and the INV-4 config gate
	$(PNPM) run lint

typecheck: ## Type-check the whole tree under strict mode
	$(PNPM) run typecheck

licence: ## Fail on AGPL, GPL, SSPL or unknown licences anywhere in the tree (LIC-05, CON-03)
	$(PNPM) run licence

licence-register: ## Write the third-party component register (LIC-01)
	node scripts/check-licences.mjs --register LICENCES.md

verify: typecheck lint build test licence ## The gate: typecheck, lint, build, test, licence
	@echo "verify: passed"

clean: ## Remove build output, caches and installed dependencies
	rm -rf node_modules apps/*/node_modules packages/*/node_modules
	rm -rf apps/*/dist apps/*/build apps/*/.next apps/*/out packages/*/dist
	rm -rf coverage .eslintcache
	find . -name '*.tsbuildinfo' -not -path './node_modules/*' -delete
