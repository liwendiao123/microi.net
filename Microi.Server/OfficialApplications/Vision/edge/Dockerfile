FROM python:3.12-slim@sha256:1148dbb014615300fa7e713b2f94f550c0d1c69780c0805f84f093ceee34dd0b
WORKDIR /app
# OpenCV PCA 和 NumPy 各有独立 BLAS 池；cv2.setNumThreads 不限制它们。
ENV OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
COPY requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt && useradd --uid 10001 --create-home vision
COPY server.py public_trial.py realtime_frames.py body_relative_faces.py current_phone_roi.py low_frequency_phone_roi.py visible_faces.py behavior_provider.py relay.py rtdetr.py rfdetr.py launch.py behavior_jobs.py current_behavior.py remote_media.py range_bridge.py timeline_jobs.py timeline_service.py timeline_behavior.py timeline_faces.py face_locations.py person_locations.py fov_person.py speed_person.py realtime_profiles.py motion_regions.py tracking.py tracking_service.py tracking_batch.py identity_pool.py file_frame_detector.py file_frame_service.py builtin_models.py helmet_detector.py helmet_candidates.py /app/
COPY vendor /app/vendor
COPY THIRD-PARTY-NOTICES.md /app/THIRD-PARTY-NOTICES.md
USER 10001:10001
EXPOSE 61502
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:61502/health',timeout=4)"
ENTRYPOINT ["python","-B","/app/server.py"]
