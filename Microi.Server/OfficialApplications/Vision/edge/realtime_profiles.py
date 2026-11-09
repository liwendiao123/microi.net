"""Exact trusted source-HD profiles. Pure lookup; no model loads or request-selectable policy."""
OLD_FOV_ALGORITHM='RFDETR-N384+FOVTiny416+YOLOX-S640-MotionROI/1'
FAST_ALGORITHM='FOVTiny832+FOVTiny416-TwoCurrentROI/1'
RECT_ALGORITHM='FOVTiny1088x640+FOVTiny416-TwoCurrentROI/1'
HARDPOS_RECT_ALGORITHM='FOVTiny1088x640+HardPositiveTiny416-TwoCurrentROI/1'
NANO_SHA='3fcbba0f68bad4939fdf1c38f432783b95691e2869af3be369780aa5be67abb2'
FAST_GLOBAL_SHA='1f86e97430daf8c6f6c3ef7af48b4bcc28bbe897b0e4dab3045ae6b6d7c12159'
RECT_GLOBAL_SHA='ed1105dc8259c93c5c8358f83fa68f0ff8b661b301fea7ff9195535504504d77'
REFINER_SHA='e5accedc4af35336e992b9383bff6d2ce65ac8ba810824319c7163a5874225d1'
HARDPOS_REFINER_SHA='07b3da7404d6203e959b0d11a3943bacdf1e303f350d30cc9c6cf00d4850624e'
PHONE_SHA='c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'
_PROFILES={
 OLD_FOV_ALGORITHM:(NANO_SHA,{'discovery':NANO_SHA,'refiner':REFINER_SHA,'global':PHONE_SHA}),
 FAST_ALGORITHM:(FAST_GLOBAL_SHA,{'global':FAST_GLOBAL_SHA,'refiner':REFINER_SHA,'phone':PHONE_SHA}),
 RECT_ALGORITHM:(RECT_GLOBAL_SHA,{'global':RECT_GLOBAL_SHA,'refiner':REFINER_SHA,'phone':PHONE_SHA}),
 HARDPOS_RECT_ALGORITHM:(RECT_GLOBAL_SHA,{'global':RECT_GLOBAL_SHA,'refiner':HARDPOS_REFINER_SHA,'phone':PHONE_SHA}),
}
def artifacts_for(algorithm):
    value=_PROFILES.get(algorithm) if isinstance(algorithm,str) else None
    return dict(value[1]) if value is not None else None
def primary_for(algorithm):
    value=_PROFILES.get(algorithm) if isinstance(algorithm,str) else None
    return value[0] if value is not None else None
def source_profile(algorithm):
    return artifacts_for(algorithm) is not None
