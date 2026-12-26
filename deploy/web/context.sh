#!/usr/bin/env bash
# Stage just the files the web image needs. Never upload the working tree or local secrets.
set -euo pipefail
umask 022
cd "$(dirname "$0")/../.."
dest=${1:?Pass a new directory outside the repository}
mkdir "$dest"
git archive HEAD backend src streamlit_app.py streamlit_component/index.html \
  requirements.txt package.json package-lock.json index.html tsconfig.json \
  vite.config.ts tailwind.config.js postcss.config.js deploy/web/Dockerfile | tar -xf - -C "$dest"
mv "$dest/deploy/web/Dockerfile" "$dest/Dockerfile"
