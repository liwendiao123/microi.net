"""原生1280继承预处理契约回归；合成RAW不作为模型准确率证据。"""
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge'))
from file_frame_detector import FileFrameDetector, MODEL_SHA256
from person_locations import PersonDetector

S640_SHA256 = 'c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063'


class NativeDetectorShapeTests(unittest.TestCase):
    def fixture(self, size=1280):
        work = tempfile.TemporaryDirectory(prefix='vision-native-shape-')
        self.addCleanup(work.cleanup)
        path = Path(work.name) / 'synthetic.onnx'
        path.write_bytes(b'synthetic contract fixture; not model weights')
        native = Mock()
        native.get_inputs.return_value = [SimpleNamespace(name='images', shape=[1, 3, size, size], type='tensor(float)')]
        count = 33600 if size == 1280 else 8400
        native.get_outputs.return_value = [SimpleNamespace(shape=[1, count, 85], type='tensor(float)')]
        output = np.zeros((1, count, 85), np.float32)
        native.run.return_value = [output]
        return path, native, output

    def image(self):
        # 有效原始全景；固定BGR角块在两个缩放尺寸下均保留原通道顺序。
        image = np.zeros((720, 1280, 3), np.uint8)
        image[::2] = 255
        image[:4, :4] = [3, 2, 1]
        return image

    def test_native1280_locate_calls_inherited_preprocessing_and_maps_original_boxes(self):
        path, native, output = self.fixture()
        # 固定合成RAW：一个人体、一个重叠重复框、一个低于阈值的人体，
        # 以及被其它类别胜出的框；只验证契约，不冒充产品实际检测。
        for index, dx, score in ((6450, .5, .9), (6451, -.5, .7), (6470, .5, .499), (6490, .5, .9)):
            output[0, index, :4] = [dx, .5, np.log(10), np.log(20)]
            output[0, index, 4] = 1
            output[0, index, 5] = score
        output[0, 6490, 84] = .99
        with patch('file_frame_detector.hashlib.file_digest', return_value=SimpleNamespace(hexdigest=lambda: MODEL_SHA256)), \
                patch('file_frame_detector.ort.InferenceSession', return_value=native) as create:
            detector = FileFrameDetector(path)
            result = detector.locate_native(self.image())
        self.assertTrue(result['valid'])
        self.assertEqual(result['coverage'], 'Full')
        self.assertEqual(len(result['people']), 1)
        self.assertAlmostEqual(result['people'][0]['score'], .9, places=6)
        expected = {'x': .284375, 'y': 244 / 720, 'w': .0625, 'h': 160 / 720}
        for key, value in expected.items():
            self.assertAlmostEqual(result['people'][0]['box'][key], value, places=6)
        tensor = native.run.call_args.args[1]['images']
        self.assertEqual(tensor.shape, (1, 3, 1280, 1280))
        self.assertEqual(tensor.dtype, np.float32)
        self.assertEqual(tensor[0, :, 0, 0].tolist(), [3, 2, 1])
        self.assertTrue(np.all(tensor[0, :, 1000, 0] == 114))
        self.assertEqual(create.call_args.kwargs['providers'], ['CPUExecutionProvider'])
        self.assertEqual(detector.input_shape, (1, 3, 1280, 1280))

    def test_original640_detector_keeps_its_tensor_scale_and_original_coordinates(self):
        path, native, output = self.fixture(640)
        output[0, 1625, :4] = [.5, .5, np.log(5), np.log(10)]
        output[0, 1625, 4:6] = [1, .9]
        with patch('person_locations.hashlib.file_digest', return_value=SimpleNamespace(hexdigest=lambda: S640_SHA256)), \
                patch('person_locations.ort.InferenceSession', return_value=native):
            detector = PersonDetector(path)
            people = detector(self.image())
        self.assertEqual(len(people), 1)
        expected = {'x': .2875, 'y': 248 / 720, 'w': .0625, 'h': 160 / 720}
        for key, value in expected.items():
            self.assertAlmostEqual(people[0]['box'][key], value, places=6)
        tensor = native.run.call_args.args[1]['images']
        self.assertEqual(tensor.shape, (1, 3, 640, 640))
        self.assertEqual(tensor.dtype, np.float32)
        self.assertEqual(tensor[0, :, 0, 0].tolist(), [3, 2, 1])
        self.assertTrue(np.all(tensor[0, :, 500, 0] == 114))
        self.assertEqual(detector.input_shape, (1, 3, 640, 640))
        self.assertEqual(detector.sha256, S640_SHA256)

    def test_native_export_rejects_changed_or_dynamic_shapes_before_inference(self):
        invalid = [
            {'inputShape': [1, 3, 640, 640]},
            {'inputShape': [1, 3, 1280, 640]},
            {'inputShape': [1, 3, 'height', 'width']},
            {'inputShape': [None, 3, 1280, 1280]},
            {'inputCount': 0}, {'inputCount': 2},
            {'inputType': 'tensor(float16)'},
            {'outputShape': [1, 8400, 85]},
            {'outputShape': [1, 33600, 6]},
            {'outputType': 'tensor(float16)'},
            {'outputCount': 0}, {'outputCount': 2},
        ]
        for change in invalid:
            with self.subTest(change=change):
                path, native, _ = self.fixture()
                input = SimpleNamespace(name='images', shape=change.get('inputShape', [1, 3, 1280, 1280]),
                                        type=change.get('inputType', 'tensor(float)'))
                output = SimpleNamespace(shape=change.get('outputShape', [1, 33600, 85]),
                                         type=change.get('outputType', 'tensor(float)'))
                native.get_inputs.return_value = [input] * change.get('inputCount', 1)
                native.get_outputs.return_value = [output] * change.get('outputCount', 1)
                with patch('file_frame_detector.hashlib.file_digest', return_value=SimpleNamespace(hexdigest=lambda: MODEL_SHA256)), \
                        patch('file_frame_detector.ort.InferenceSession', return_value=native):
                    with self.assertRaisesRegex(ValueError, '模型协议'):
                        FileFrameDetector(path)
                native.run.assert_not_called()


if __name__ == '__main__':
    unittest.main()
