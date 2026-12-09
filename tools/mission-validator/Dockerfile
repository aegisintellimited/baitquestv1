FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /opt/baitquest-validator

COPY tools/mission-validator/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY tools/mission-validator/validate_mission.py ./validate_mission.py
COPY tools/mission-validator/schema ./schema

RUN useradd --create-home --uid 10001 validator
USER 10001:10001

ENTRYPOINT ["python", "/opt/baitquest-validator/validate_mission.py"]
