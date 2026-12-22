FROM python:3.13-slim
RUN pip install --no-cache-dir 'Pillow>=11,<13'
WORKDIR /app
COPY gallery.py .
ENV GLANCE_BIND=0.0.0.0
USER 65534:65534
CMD ["python", "gallery.py"]
