"""Image-size-driven geometry properties; no recording/person coordinates."""
import random,unittest,pathlib,sys
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]/'edge'))
from motion_regions import best_region

class Tests(unittest.TestCase):
    def test_bottom_native_edge_gap_does_not_mask_internal_padding(self):
        regions=[(600,400,200,200),(700,400,200,200)]
        self.assertEqual(best_region((740,500,50,99.5),regions,1000,600),regions[1])

    def test_top_native_edge_gap_does_not_mask_internal_padding(self):
        regions=[(600,0,200,200),(700,0,200,200)]
        self.assertEqual(best_region((740,.5,50,99.5),regions,1000,600),regions[1])

    def test_left_native_edge_gap_does_not_mask_internal_padding(self):
        regions=[(0,100,200,200),(0,200,200,200)]
        self.assertEqual(best_region((.5,240,99.5,50),regions,1000,600),regions[1])

    def test_right_native_edge_gap_does_not_mask_internal_padding(self):
        regions=[(800,100,200,200),(800,200,200,200)]
        self.assertEqual(best_region((900,240,99.5,50),regions,1000,600),regions[1])

    def test_portrait_source_keeps_same_generic_boundary_rule(self):
        regions=[(0,700,200,200),(0,800,200,200)]
        self.assertEqual(best_region((.5,840,99.5,50),regions,600,1000),regions[1])

    def test_full_source_roi_with_no_internal_sides_is_valid(self):
        region=(0,0,200,200);self.assertEqual(best_region((50,70,60,80),[region],200,200),region)

    def test_visible_body_containment_remains_first_objective(self):
        regions=[(0,400,200,200),(100,400,200,200)]
        self.assertEqual(best_region((180,500,80,99.5),regions,1000,600),regions[1])

    def test_center_distance_breaks_equal_internal_margin_tie(self):
        regions=[(200,100,400,200),(100,100,400,200)]
        self.assertEqual(best_region((320,150,20,20),regions,1000,600),regions[1])

    def test_nonboundary_candidates_do_not_regress_containment_or_padding(self):
        regions=[(100,100,200,200),(200,100,200,200),(100,200,200,200),(200,200,200,200)]
        rng=random.Random(9327)
        def original_objectives(box,region):
            x1,y1,w,h=box;x2=x1+w;y2=y1+h;x,y,rw,rh=region
            common=max(0,min(x2,x+rw)-max(x1,x))*max(0,min(y2,y+rh)-max(y1,y))
            return common/max(1,w*h),min(x1-x,y1-y,x+rw-x2,y+rh-y2)
        for _ in range(60):
            box=(rng.uniform(110,320),rng.uniform(110,320),rng.uniform(10,70),rng.uniform(10,70))
            chosen=best_region(box,regions,1000,600)
            self.assertEqual(original_objectives(box,chosen),max(original_objectives(box,r) for r in regions))

    def test_small_source_edge_gaps_and_region_order_do_not_switch_best_context(self):
        left=(600,400,200,200);right=(700,400,200,200)
        for gap in (.00001,.1,.5,1.8):
            box=(740,500,50,100-gap)
            self.assertEqual(best_region(box,[left,right],1000,600),right)
            self.assertEqual(best_region(box,[right,left],1000,600),right)

if __name__=='__main__':unittest.main()
