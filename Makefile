.DEFAULT_GOAL := help

# Export selectors directly. Recipe interpolation would treat their contents as shell code.
export SIMULATOR
export DEVICE
export CONFIGURATION
export DEVELOPMENT_TEAM
export APP_VARIANT

.PHONY: help setup start start-local start-preview ios-sim ios-device ios-device-local build-ios-sim build-ios-device build-ios-device-local check test typecheck lint format format-check icons

help: ## Show local development commands
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-20s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: ## Check local iOS prerequisites and install locked npm dependencies
	node scripts/setup.mjs

start: ## Start Metro for a development build
	npm run start

start-local: ## Start Metro for HandyLANdy Local on port 8082
	APP_VARIANT=local npm run start -- --port 8082

start-preview: ## Start Metro with demo mode initially enabled in Debug builds
	EXPO_PUBLIC_PRINTER_PREVIEW=1 npm run start

ios-sim: ## Build, install and run on an iOS simulator (optional SIMULATOR=name-or-UDID)
	node scripts/ios.mjs run simulator

ios-device: ## Build, install and run on an iPhone/iPad (optional DEVICE=name-or-UDID)
	node scripts/ios.mjs run device

ios-device-local: ## Build and run HandyLANdy Local alongside TestFlight (optional DEVICE=name-or-UDID)
	APP_VARIANT=local node scripts/ios.mjs run device

build-ios-sim: ## Compile simulator app into build/ios-simulator (default Release; no Metro)
	node scripts/ios.mjs build simulator

build-ios-device: ## Compile signed device app into build/ios-device (default Release; no Metro)
	node scripts/ios.mjs build device

build-ios-device-local: ## Compile HandyLANdy Local into build/ios-device-local (default Release)
	APP_VARIANT=local node scripts/ios.mjs build device

check: ## Check formatting, TypeScript, ESLint and automated tests
	npm run check

test: ## Run automated tests
	npm test

typecheck: ## Check TypeScript
	npm run typecheck

lint: ## Run ESLint
	npm run lint

format: ## Format source, tests and contributor configuration
	npm run format

format-check: ## Check formatting without changing files
	npm run format:check

icons: ## Regenerate app and splash icons from assets/icon.svg
	npm run icons
