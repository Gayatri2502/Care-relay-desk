FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt uvicorn
COPY main.py schema.sql availability.json ./
USER nobody
EXPOSE 4175
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "4175"]
