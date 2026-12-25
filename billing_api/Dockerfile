# Built by Cloud Run from this folder alone (setup.sh). The code imports itself as `billing_api`, so it goes into a folder of that name.
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --system --no-create-home nutriai
COPY . billing_api/
USER nutriai
# No access log: the addresses in it can hold what belongs to one sign-in.
CMD ["sh", "-c", "exec uvicorn --factory billing_api.app:from_environment --host 0.0.0.0 --port ${PORT:-8080} --no-access-log --no-server-header"]
