# 构建方必须提供正式审核的官方Python不可变digest，不预造已发布镜像或浮动版本。
ARG PYTHON_IMAGE
FROM ${PYTHON_IMAGE}
COPY --chown=10001:10001 host-collector.py /opt/microi-status/host-collector.py
USER 10001:10001
ENTRYPOINT ["python", "-B", "/opt/microi-status/host-collector.py"]
