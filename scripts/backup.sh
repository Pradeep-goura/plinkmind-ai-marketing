#!/bin/sh
# Saves the database and uploaded files to backups/plinkmind-data-<date>.tar.gz. Run it from the project folder.
set -e
mkdir -p backups
docker compose stop app
docker run --rm -v "$(basename "$PWD")_app-data:/data:ro" -v "$PWD/backups:/backup" alpine tar czf "/backup/plinkmind-data-$(date +%Y%m%d-%H%M).tar.gz" -C /data .
docker compose start app
ls -lh backups | tail -3
