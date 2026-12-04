FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
# 스키마가 뒤처졌으면 앱이 뜨면서 맞춘다 (app/main.py migrate_if_behind, docs/10 C-7)
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
