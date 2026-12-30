# The one place to start anything. Run "make" or "make help" to see what there is.

.DEFAULT_GOAL := help
.PHONY: help dev build check test up public down logs clean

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

# Who can reach it: 127.0.0.1 is this computer only, 0.0.0.0 is everyone who can reach this
# computer. "make dev" starts closed, Docker starts open. To change it: make dev BIND=0.0.0.0
ifdef BIND
export BIND
endif

help: ## Show this list
	@grep -E '^[a-z]+:.*## ' $(MAKEFILE_LIST) | awk -F ':.*## ' '{ printf "  make %-8s %s\n", $$1, $$2 }'

dev: node_modules ## Run it on http://localhost:4860 and rebuild on every change (BIND=0.0.0.0 lets others in)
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

public: ## Run it in Docker on the internet: make public HUMDRUM_HOST=humdrum.example.com
ifeq ($(origin HUMDRUM_HOST),file)
	@echo "Say under which name: make public HUMDRUM_HOST=humdrum.example.com"; exit 1
else
	HUMDRUM_SITE=public HUMDRUM_HTTPS_PORT=443 HUMDRUM_HTTP_PORT=80 docker compose up --build --detach --wait
	@echo
	@echo "  humdrum: https://$(HUMDRUM_HOST)"
endif

down: ## Stop it. The certificate stays, so devices keep trusting it
	docker compose down

logs: ## Follow what the container says (Ctrl+C stops looking)
	docker compose logs --follow

clean: ## Remove what was built
	rm -rf dist

node_modules: package-lock.json
	npm ci
	@touch node_modules
