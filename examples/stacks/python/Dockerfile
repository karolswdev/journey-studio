# Corner Shop in Python. One file, standard library only.
FROM python:3-alpine
WORKDIR /app
COPY app.py .
# Inside a container the app listens on every interface; the published port decides who can reach it.
ENV HOST=0.0.0.0 PORT=4481 PYTHONUNBUFFERED=1
USER nobody
EXPOSE 4481
CMD ["python3", "app.py"]
