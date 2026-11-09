"""Frozen FOV metadata/runtime negatives; fake tiny files and mocked ORT only."""
import pathlib,sys,tempfile,unittest
from types import SimpleNamespace
from unittest.mock import Mock,patch
import numpy as np
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from person_locations import PersonDetector,PERSON_MODELS
from face_locations import FaceLocationError
from fov_person import FOV_SHA
class Registration(unittest.TestCase):
    def test_explicit_nospin_sets_actual_session_options_without_changing_threads(self):
        path,n,h,s=self.stub();options=Mock()
        with h,s,patch('person_locations.ort.SessionOptions',return_value=options),patch('person_locations.ort.InferenceSession',return_value=n) as native:
            PersonDetector(path,allow_spinning=False)
        self.assertEqual(options.intra_op_num_threads,2);self.assertEqual(options.inter_op_num_threads,1)
        self.assertEqual(options.add_session_config_entry.call_args_list,[unittest.mock.call('session.intra_op.allow_spinning','0'),unittest.mock.call('session.inter_op.allow_spinning','0')])
        self.assertIs(native.call_args.kwargs['sess_options'],options);n.run.assert_not_called()
    def test_default_runtime_does_not_set_spinning_entries_and_invalid_type_rejects(self):
        path,n,h,s=self.stub();options=Mock()
        with h,s,patch('person_locations.ort.SessionOptions',return_value=options),patch('person_locations.ort.InferenceSession',return_value=n):PersonDetector(path)
        options.add_session_config_entry.assert_not_called()
        for value in (0,1,'false',None):
            with self.assertRaises(ValueError):PersonDetector(path,allow_spinning=value)
    def stub(self,*,size=20258871,shape=None,input_shape=None,input_type='tensor(float)',output_type='tensor(float)',digest=FOV_SHA):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup)
        path=pathlib.Path(tmp.name)/'fake.onnx';path.write_bytes(b'not weights')
        native=Mock();native.get_inputs.return_value=[SimpleNamespace(name='images',shape=input_shape or [1,3,416,416],type=input_type)]
        native.get_outputs.return_value=[SimpleNamespace(name='raw',shape=shape or [1,3549,85],type=output_type)]
        return path,native,patch('person_locations.hashlib.file_digest',return_value=SimpleNamespace(hexdigest=lambda:digest)),patch.object(pathlib.Path,'stat',return_value=SimpleNamespace(st_size=size))
    def load(self,**kw):
        path,native,digest,size=self.stub(**kw)
        with digest,size,patch('person_locations.ort.InferenceSession',return_value=native):d=PersonDetector(path)
        return d,native
    def test_exact_v1_registration_is_fp32_raw80_unvalidated_no_phones(self):
        d,n=self.load();self.assertEqual(d.spec['bytes'],20258871)
        self.assertEqual(d.spec['rawShape'],[1,3549,85]);self.assertEqual(d.spec['size'],416)
        self.assertFalse(d.spec['accuracyValidated']);self.assertFalse(d.spec['phoneEvidenceEligible']);n.run.assert_not_called()
    def test_size_and_unknown_hash_reject_before_native(self):
        for changes in ({'size':20258870},{'digest':'0'*64},{'digest':'70bc05ff0e51838b259cdb50a3d344ef24d272c5fd7ee53549429dcfe2fa01b7'}):
            path,n,h,s=self.stub(**changes)
            with h,s,patch('person_locations.ort.InferenceSession',return_value=n) as load:
                with self.assertRaises(ValueError):PersonDetector(path)
                load.assert_not_called()
    def test_metadata_input_dtype_and_full80_output_are_mandatory(self):
        for kw in ({'input_shape':[1,3,640,640]},{'input_type':'tensor(float16)'},{'shape':[1,3549,6]},{'shape':[1,8400,85]},{'output_type':'tensor(float16)'}):
            with self.subTest(kw=kw):
                with self.assertRaises(ValueError):self.load(**kw)
    def test_runtime_shape_and_dtype_and_finite_negatives(self):
        d,n=self.load()
        for output in (np.zeros((1,3549,6),np.float32),np.zeros((1,8400,85),np.float32),np.zeros((1,3549,85),np.float16),np.full((1,3549,85),np.nan,np.float32)):
            n.run.return_value=[output]
            with self.assertRaises(FaceLocationError):d.objects(np.zeros((416,416,3),np.uint8))
    def test_zero_or_multiple_native_inputs_are_rejected(self):
        for count in (0,2):
            path,n,h,s=self.stub();n.get_inputs.return_value=n.get_inputs.return_value*count
            with h,s,patch('person_locations.ort.InferenceSession',return_value=n):
                with self.assertRaises(ValueError):PersonDetector(path)
    def test_phone67_disabled_but_all80_class_competition_stays(self):
        d,n=self.load();out=np.zeros((1,3549,85),np.float32)
        for index,label,score in ((1,67,.95),(100,0,.8),(101,0,.8)):
            out[0,index,:4]=[.5,.5,np.log(16/8),np.log(64/8)]
            out[0,index,4]=1;out[0,index,label+5]=score
        out[0,101,5+79]=.99;n.run.return_value=[out]
        result=d.objects(np.zeros((416,416,3),np.uint8),track_candidates=True)
        self.assertEqual(result['phones'],[]);self.assertEqual(len(result['people']),1)
        self.assertEqual(len(result['trackCandidates']),1);self.assertAlmostEqual(result['people'][0]['score'],.8,places=6)
        tensor=n.run.call_args.args[1]['images'];self.assertEqual(tensor.shape,(1,3,416,416));self.assertEqual(tensor.dtype,np.float32)
