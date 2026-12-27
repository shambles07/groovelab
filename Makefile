# The one place to start anything. Run "make" or "make help" to see what there is.

.DEFAULT_GOAL := help
.PHONY: help dev build check test clean

help: ## Show this list
	@grep -E '^[a-z]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{ printf "  make %-8s %s\n", $$1, $$2 }'

dev: node_modules ## Run humdrum on http://localhost:4860 and rebuild on every change
	npm run --silent dev

build: node_modules ## Build the finished page into dist/
	npm run --silent build

check: node_modules ## Look for mistakes in the types, without running anything
	npm run --silent check

test: check ## Run every test: timing, sound, processor load, and the page in Chromium
	npm test

clean: ## Remove what was built
	rm -rf dist

node_modules: package-lock.json
	npm ci
	@touch node_modules
