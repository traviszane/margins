PYTHON ?= python3
VENV   := .venv
PY     := $(VENV)/bin/python

.PHONY: setup test build dev mcp clean

setup: ## Create .venv, install the project and dev tools, enable the pre-commit test hook
	@$(PYTHON) -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else "Python 3.11+ required")'
	$(PYTHON) -m venv $(VENV)
	$(PY) -m pip install --quiet --upgrade pip
	$(PY) -m pip install --quiet -e ".[dev]"
	npm ci --silent
	@if [ -d .git ]; then git config core.hooksPath .githooks && echo "Pre-commit hook enabled (runs make test)."; fi

test: ## Run all tests (offline): TypeScript core incl. canary tests, typecheck, Python
	npm test --silent
	$(PY) -m pytest -q

build: ## Build the static site into dist/
	npm run build --silent

dev: ## Build and serve dist/ at http://localhost:4321
	npm run dev --silent

mcp: ## Start the MCP server on stdio
	$(PY) -m margins.mcp_server

clean:
	rm -rf $(VENV) .pytest_cache src/*.egg-info node_modules dist
