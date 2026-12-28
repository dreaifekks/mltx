BASE ?= origin/master
TIP ?= HEAD

.PHONY: check check-fast check-static validate build package test test-fast check-privacy check-test-health check-attribution

check: check-privacy check-test-health build validate
	EXT_DIR=dist/chrome npm test

check-fast: check-privacy check-test-health build validate
	XM_SKIP_LEGACY=1 EXT_DIR=dist/chrome npm test

check-static: check-privacy check-test-health validate

validate:
	node scripts/validate.mjs

build:
	npm run build

package:
	npm run package

test: build
	EXT_DIR=dist/chrome npm test

test-fast: build
	XM_SKIP_LEGACY=1 EXT_DIR=dist/chrome npm test

check-privacy:
	@bash "$(CURDIR)/scripts/check-privacy.sh"

check-test-health:
	@bash "$(CURDIR)/scripts/check-test-health.sh"

check-attribution:
	@python3 "$(CURDIR)/scripts/check-attribution.py" "$(BASE)" "$(TIP)"
