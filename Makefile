# The one place to start anything. Run "make" or "make help" to see what there is.

.DEFAULT_GOAL := help
.PHONY: help dev build check test up down logs clean

# The name other devices on your network can use for this computer. Any of these can be
# changed, for example: make up HUMDRUM_HOST=192.168.1.20
ifeq ($(shell uname),Darwin)
HUMDRUM_HOST ?= $(shell scutil --get LocalHostName | tr A-Z a-z).local
else
HUMDRUM_HOST ?= $(shell hostname | tr A-Z a-z).local
endif
HUMDRUM_HTTPS_PORT ?= 8443
HUMDRUM_HTTP_PORT ?= 8080
export HUMDRUM_HOST HUMDRUM_HTTPS_PORT HUMDRUM_HTTP_PORT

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

up: ## Run humdrum in Docker, over HTTPS, for every device on your network
	docker compose up --build --detach --wait
	@echo
	@echo "  humdrum:                https://$(HUMDRUM_HOST):$(HUMDRUM_HTTPS_PORT)"
	@echo "  first visit on a device: http://$(HUMDRUM_HOST):$(HUMDRUM_HTTP_PORT)"

down: ## Stop it. The certificate stays, so devices keep trusting it
	docker compose down

logs: ## Follow what the container says (Ctrl+C stops looking)
	docker compose logs --follow

clean: ## Remove what was built
	rm -rf dist

node_modules: package-lock.json
	npm ci
	@touch node_modules
