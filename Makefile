.PHONY: selfhost build up up-postgres down logs help

COMPOSE = docker compose
POSTGRES = $(COMPOSE) -f docker-compose.yml -f docker-compose.selfhost.yml

help:
	@echo "make selfhost     Create .env and show the next steps"
	@echo "make build        Build the image"
	@echo "make up           Start with Firestore or SQLite (NEXUS_STORAGE_DRIVER in .env)"
	@echo "make up-postgres  Start with a Postgres container (POSTGRES_PASSWORD in .env)"
	@echo "make down         Stop"
	@echo "make logs         Follow the logs"

selfhost:
	@if [ -f .env ]; then echo ".env already exists."; else cp .env.example .env; echo "Created .env."; fi
	@echo "1. Fill in the Firebase values in .env (the free plan is enough)."
	@echo "2. Publish firestore.rules in the Firebase console."
	@echo "3. Run: make up   (or: make up-postgres)"
	@echo "4. Open http://localhost:6868"

build:
	$(COMPOSE) build

up:
	$(COMPOSE) up --build -d

up-postgres:
	$(POSTGRES) up --build -d

down:
	$(POSTGRES) down

logs:
	$(COMPOSE) logs -f
