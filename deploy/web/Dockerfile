FROM node:24-bookworm-slim AS frontend
WORKDIR /build
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts tailwind.config.js postcss.config.js ./
COPY src/ src/
RUN npm run build && mkdir exercise-assets && cp dist/assets/*.png dist/assets/*.wasm exercise-assets/

FROM python:3.12-slim
WORKDIR /srv
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 NUTRIAI_PREBUILT=1 \
    STREAMLIT_BROWSER_GATHER_USAGE_STATS=false STREAMLIT_SERVER_FILE_WATCHER_TYPE=none
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home --uid 10001 nutriai
COPY backend/ backend/
COPY src/data/foodEmbeddingModel.json src/data/foodAnalysisNutrients.json src/data/
COPY streamlit_app.py ./
COPY streamlit_component/index.html streamlit_component/
COPY --from=frontend /build/dist/ dist/
COPY --from=frontend /build/exercise-assets/ streamlit_component/exercise-assets/
RUN chmod -R a+rX /srv
USER nutriai
CMD ["sh","-c","exec streamlit run streamlit_app.py --server.headless=true --server.address=0.0.0.0 --server.port=${PORT:-8080}"]
