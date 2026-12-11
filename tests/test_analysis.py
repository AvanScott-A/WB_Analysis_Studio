import csv
from io import BytesIO, StringIO
import json
from math import sqrt
import unittest
from unittest.mock import patch
from uuid import uuid4
from zipfile import ZipFile
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree.ElementTree import parse

import numpy as np
from openpyxl import load_workbook
from PIL import Image
import tifffile

from app import app, path_for
from band_profile import band_rectangles, band_signal_center, hybrid_row, standardize_band_rectangles, tighten_vertical_bounds
from expression_tests import inference
from exports import charts
from prism_bridge import PRISM_XML, open_prism, prism_project, run_desktop_job
from quant import is_reference_name, resolve_proteins


class AnalysisTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_automatic_rectangles_use_middle_area_template_and_mark_signal_conflicts(self):
        dimensions = [(20,10), (22,8), (18,11), (40,18), (8,5)]
        bands = [dict(x=i*64+5, y=24, width=w, height=h, mask_label=i+1)
                 for i,(w,h) in enumerate(dimensions)]
        before = [b.copy() for b in bands]
        standardize_band_rectangles(bands, 320, 60, single_row=True)
        self.assertEqual([(b["width"],b["height"]) for b in bands], [(18,11)]*5)
        self.assertEqual([b["rectangle_review"] for b in bands], [True,True,False,True,False])
        for old, new in zip(before,bands):
            self.assertEqual(new["mask_label"],old["mask_label"])
            self.assertEqual(new["detected_rect"],{key:old[key] for key in ("x","y","width","height")})
            for start,size in (("x","width"),("y","height")):
                self.assertLessEqual(abs(2*new[start]+new[size]-2*old[start]-old[size]), 1)
        close = [dict(x=2,y=4,width=20,height=8), dict(x=23,y=4,width=12,height=8), dict(x=36,y=4,width=20,height=8)]
        standardize_band_rectangles(close, 70, 20, single_row=True)
        self.assertEqual([(b["width"],b["height"]) for b in close],[(20,8)]*3)
        self.assertTrue(close[1]["rectangle_review"])
        offset = [dict(x=0,y=4,width=20,height=8), dict(x=22,y=4,width=10,height=8), dict(x=41,y=4,width=20,height=8)]
        standardize_band_rectangles(offset, 66, 20, single_row=True)
        self.assertEqual([(b["width"],b["height"]) for b in offset],[(20,8)]*3)
        self.assertEqual(offset[1]["x"],17)
        self.assertTrue(offset[1]["rectangle_review"])
        different_shapes = [dict(x=5,y=3,width=26,height=10), dict(x=42,y=3,width=18,height=17)]
        standardize_band_rectangles(different_shapes, 80, 24, single_row=True)
        self.assertEqual([(b["width"],b["height"]) for b in different_shapes],[(26,10)]*2)
        self.assertTrue(different_shapes[1]["rectangle_review"])
        scan_edge = [dict(x=3,y=0,width=12,height=4), dict(x=25,y=6,width=12,height=12), dict(x=45,y=6,width=12,height=12)]
        standardize_band_rectangles(scan_edge, 60, 32, single_row=True, top=-6)
        self.assertEqual((scan_edge[0]["y"],scan_edge[0]["height"]),(-4,12))

    def test_band_center_uses_local_signal_in_each_polarity(self):
        y,x=np.mgrid[:48,:100]+.5
        spot=100*np.exp(-((x-27.5)/5)**2-((y-18.5)/2.5)**2)
        neighbor=150*np.exp(-((x-43.5)/2)**2-((y-18.5)/2)**2)
        raw=np.round(90+.18*x+spot+neighbor).astype(np.uint16)
        biased=dict(x=24,y=17,width=17,height=10)
        flat=dict(x=60,y=10,width=15,height=12)
        for pixels,polarity in ((raw,"light"),(255-raw,"dark")):
            with self.subTest(polarity=polarity):
                doc,_=self.document(pixels,correction="global")
                doc["settings"]["polarity"]=polarity
                response=self.post("/api/band-centers",dict(id=doc["id"],settings=doc["settings"],rectangles=[biased,flat]))
                self.assertEqual(response.status_code,200)
                center,weak=response.json["centers"]
                self.assertAlmostEqual(center["x"],27.5,delta=1)
                self.assertAlmostEqual(center["y"],18.5,delta=1)
                self.assertIsNone(weak)
        bands=[{**biased,"signal_center":center},dict(x=52,y=21,width=12,height=8),dict(x=75,y=21,width=12,height=8)]
        standardize_band_rectangles(bands,100,48,single_row=True)
        self.assertEqual((bands[0]["width"],bands[0]["height"]),(12,8))
        self.assertAlmostEqual(bands[0]["x"]+6,center["x"],delta=.5)
        self.assertAlmostEqual(bands[0]["y"]+4,center["y"],delta=.5)
        self.assertIsNone(band_signal_center(np.ones((48,100)),biased))

    def test_reference_aliases_and_same_lane_priority(self):
        for name in ("TUBU1", "TUBILIN 4", "ACT", "ACT1", "ACTIN5", "β-actin", "GAPDH-2", "α-tubulin.tif",
                     "WB_TUBU1_曝光", "WB β-actin (long exposure)", "内参蛋白-01"):
            with self.subTest(name=name):
                self.assertTrue(is_reference_name(name))
        for name in ("ACTN4", "Active Caspase-3", "TUBGCP2", "GAPDHS"):
            self.assertFalse(is_reference_name(name))
        rows = [dict(protein_name=name, image_id=image, parent_lane_id=lane) for name, image, lane in (
            ("ZBP1", "a", "1"), ("ZBP1", "a", "2"), ("TUBILIN 4", "a", "1"), ("TUBILIN 4", "a", "2"),
            ("ACT", "a", "1"), ("GAPDH", "b", "1"))]
        self.assertEqual(resolve_proteins(rows, {}), ("ZBP1", "TUBILIN 4", None))
        self.assertEqual(resolve_proteins(rows, {"reference":"act"}), ("ZBP1", "ACT", None))
        rows.append(dict(protein_name="ACT", image_id="a", parent_lane_id="2"))
        self.assertIn("选择内参", resolve_proteins(rows, {})[2])

    def test_auto_plot_mode_includes_all_targets_and_excludes_loading_controls(self):
        raw=np.full((32,24),1000,np.uint16)
        for y,signal in ((4,1700),(13,1300),(20,1500),(26,1350)):
            raw[y:y+2,5:8]=signal
        doc,_=self.document(raw,correction="global")
        doc["bands"][1]["protein_name"]="WB_TUBU1_曝光"
        project=dict(images=[doc],normalization=dict(plot_mode="auto"))
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual((stats["plot_mode"],stats["target"],stats["reference"]),("single","MANF","WB_TUBU1_曝光"))
        doc["bands"] += [dict(doc["bands"][0],band_id="Band 3",protein_name="CASP3",y=20),
                         dict(doc["bands"][1],band_id="Band 4",protein_name="ACT1",y=26)]
        project["normalization"].update(reference="WB_TUBU1_曝光",targets=["MANF"])
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["plot_mode"],"multiple")
        self.assertEqual(stats["selected_targets"],["MANF","CASP3"])
        self.assertEqual([(p["target"],p["reference"]) for p in stats["panels"]],
                         [("MANF","WB_TUBU1_曝光"),("CASP3","WB_TUBU1_曝光")])
        self.assertTrue(all(p["samples"] for p in stats["panels"]))
        project["normalization"]["plot_mode"]="multiple"
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["selected_targets"],["MANF"])

    def post(self, url, payload=None, file=None):
        headers = {"X-WB-Studio": "1"}
        if file is not None:
            return self.client.post(url, data={"file": file}, headers=headers)
        return self.client.post(url, json=payload or {}, headers=headers)

    def document(self, raw, *, polarity="light", channel="Gray", correction="local", sample="Mouse A", group="Control"):
        buffer = BytesIO()
        tifffile.imwrite(buffer, raw, photometric="rgb" if raw.ndim == 3 else "minisblack")
        meta = self.post("/api/import", file=(BytesIO(buffer.getvalue()),"raw.tif")).json
        self.assertEqual(meta["bits"], raw.dtype.itemsize*8)
        h, w = raw.shape[:2]
        doc = dict(id=meta["id"], name=meta["name"], meta=meta, confirmed=True, constrain=True, mask_ids=[],
                   lanes=[dict(lane_id="Lane 1",x=1,y=1,width=w-2,height=h-2)], bands=[], undo=[], redo=[], history=[],
                   settings=dict(channel=channel,polarity=polarity,radius=3,algorithm="rolling",correction=correction))
        for i, (protein, y) in enumerate((("MANF",4),("GAPDH",13)), 1):
            doc["bands"].append(dict(band_id=f"Band {i}",parent_lane_id="Lane 1",x=5,y=y,width=3,height=2,
                                     protein_name=protein,sample_name=sample,group_name=group,quantification_method="rectangle"))
        return doc, buffer.getvalue()

    def test_legacy_project_repairs_manual_bands_in_detection_row(self):
        doc, _ = self.document(np.full((30, 42), 1000, np.uint16))
        doc.update(name="ZBP1 -2.tif", detection_region=dict(x=1,y=2,width=39,height=9))
        first, second = doc["bands"]
        first["protein_name"] = "ZBP1"
        second.update(protein_name="", source="Manual")
        for i, x in enumerate((13, 21, 30), 3):
            doc["bands"].append({**first, "band_id": f"Band {i}", "x": x, "y": 7,
                                 "protein_name": "", "source": "Manual"})
        doc["bands"][-1]["protein_inherited"] = False
        saved = self.post("/api/project/save", {"images": [doc]})
        self.assertEqual(saved.status_code, 200)
        restored = self.post("/api/project/open", file=(BytesIO(saved.data), "legacy.wbproj")).json
        bands = restored["state"]["images"][0]["bands"]
        self.assertEqual([band["protein_name"] for band in bands], ["ZBP1", "", "ZBP1", "ZBP1", ""])
        self.assertEqual(bands[0]["manual_row_id"], bands[3]["manual_row_id"])
        results = {row["band_id"]: row["protein_name"] for row in restored["results"]["rows"]}
        self.assertEqual(results["Band 4"], "ZBP1")

    def test_legacy_project_recovers_row_boundaries_from_ai_regions(self):
        doc, _ = self.document(np.full((24, 36), 1000, np.uint16), correction="global")
        target, reference = doc["bands"]
        doc["bands"] += [{**target, "band_id":"Band 3", "x":15}, {**reference, "band_id":"Band 4", "x":15}]
        doc["ai"] = [dict(method="hybrid", region=dict(x=2, y=y-2, width=26, height=6)) for y in (4, 13)]
        saved = self.post("/api/project/save", {"images":[doc]})
        opened = self.post("/api/project/open", file=(BytesIO(saved.data), "legacy-rows.wbproj"))
        self.assertEqual(opened.status_code, 200)
        restored = opened.json
        self.assertEqual(len(restored["state"]["images"][0]["row_regions"]), 2)
        self.assertEqual([(r["protein_name"], r["row_index"], r["band_label"]) for r in restored["results"]["rows"]],
                         [("MANF",1,"Band 1"), ("MANF",1,"Band 2"), ("GAPDH",2,"Band 1"), ("GAPDH",2,"Band 2")])

    def test_prism_templates_keep_graph_payload_and_check_shape(self):
        def panel(target, offset):
            return {"target":target, "groups":[{"group":"NC"},{"group":"LPS"}],
                    "samples":[{"group":group,"value":offset+value}
                               for group, values in (("NC",[.12,.23]),("LPS",[.5])) for value in values]}
        with TemporaryDirectory() as temp:
            file = Path(temp)/"data.pzfx"
            for grouped, stats in ((False,panel("CAS",0)),(True,{"panels":[panel("CAS",0),panel("PAR",1)]})):
                prism_project(stats, grouped, 0, file)
                template = file.read_bytes().replace(b"</GraphPadPrismFile>",b"<Template>example</Template></GraphPadPrismFile>")
                prism_project(stats, grouped, 0, file,template)
                root = parse(file).getroot()
                self.assertEqual(root.findtext(PRISM_XML+"Template"), "example")
                self.assertEqual([node.text for node in root.iter(PRISM_XML+"Title")][-2:], ["NC","LPS"])
                self.assertEqual(next(root.iter(PRISM_XML+"Subcolumn")).findtext(PRISM_XML+"d"),
                                 "CAS" if grouped else "0.12")
                with self.assertRaisesRegex(ValueError,"数据表类型"):
                    other = panel("CAS",0) if grouped else {"panels":[panel("CAS",0)]}
                    prism_project(other,not grouped,0,file,template)

    def test_prism_opens_saved_project_after_script_finishes(self):
        with TemporaryDirectory() as temp:
            folder=Path(temp)
            document=folder/"WB Expression verified.pzfx"
            program=folder/"Prism.exe"
            def launch(command, **kwargs):
                if isinstance(command,str):
                    document.write_bytes(b"<GraphPadPrismFile></GraphPadPrismFile>")
            with patch("prism_bridge.subprocess.Popen",side_effect=launch) as spawn, patch(
                "prism_bridge.show_prism_window",return_value="foreground"
            ) as show:
                self.assertEqual(run_desktop_job(folder,"prism",dict(program=str(program),document=document.name)),
                                 "foreground")
            first,second=spawn.call_args_list
            self.assertIn(f'@"{folder / "open.pzc"}"',first.args[0])
            self.assertEqual(second.args[0],[str(program),str(document)])
            show.assert_called_once_with(document.name)

    def test_prism_10_opens_data_with_one_native_launch(self):
        panel = {"target":"CAS", "groups":[{"group":"NC"},{"group":"LPS"}],
                 "samples":[{"group":"NC","value":.2},{"group":"LPS","value":.5}]}
        with TemporaryDirectory() as temp:
            folder=Path(temp)
            program=folder/"Prism.exe"
            for grouped in (False,True):
                stats={"panels":[panel]} if grouped else panel
                with patch("prism_bridge.prism_executable",return_value=(program,"10")), patch(
                    "prism_bridge.desktop_job",return_value="foreground"
                ) as launch:
                    self.assertEqual(open_prism("unused",stats,grouped,0,folder),"foreground")
                work, action=launch.call_args.args
                self.assertEqual(action,"prism-direct")
                self.assertFalse((work/"open.pzc").exists())
                root=parse(work/launch.call_args.kwargs["document"]).getroot()
                self.assertIsNotNone(root.find(PRISM_XML+"Template"))
                self.assertEqual(root.find(PRISM_XML+"Table").get("TableType"),"TwoWay" if grouped else "OneWay")

    def test_16bit_hand_calculated_and_background(self):
        raw = np.full((22,16),1000,np.uint16)
        raw[4:6,5:8] = 1400
        raw[13:15,5:8] = 1200
        doc, _ = self.document(raw)
        first = self.post("/api/measure",{"images":[doc]}).json["rows"][0]
        self.assertEqual(first["integrated_density"],8400)
        self.assertEqual(first["signal_integrated_density"],8400)
        self.assertEqual(first["mean_gray_value"],1400)
        self.assertEqual(first["background_mean"],1000)
        self.assertEqual(first["ctcf"],8400-6*1000)
        self.assertAlmostEqual(first["pixel_corrected_integrated_density"],2400-6*(3-sqrt(8)))
        doc["settings"]["correction"]="global"
        rolling = self.post("/api/measure",{"images":[doc]}).json["rows"][0]
        self.assertAlmostEqual(rolling["corrected_integrated_density"],2400-6*(3-sqrt(8)))
        del doc["settings"]["radius"]
        default = self.post("/api/measure",{"images":[doc]}).json["rows"][0]
        self.assertEqual(default["radius"],50)
        self.assertEqual(default["background_algorithm"],"rolling")
        self.assertAlmostEqual(default["corrected_mean_signal"],400-(50-sqrt(2499)))
        preview = self.post("/api/measure/preview", {**doc, "confirmed": False}).json["rows"][0]
        self.assertEqual(preview["corrected_integrated_density"],default["corrected_integrated_density"])
        self.assertEqual(preview["measured_area"],default["measured_area"])
        self.assertEqual(default["mean_gray_value"],1400)
        for view in ["original","background","corrected"]:
            response=self.client.get(f"/api/image/{doc['id']}?channel=Gray&view={view}&radius=3")
            self.assertEqual(response.status_code,200)
            self.assertEqual(Image.open(BytesIO(response.data)).size,(16,22))

    def test_dark_16bit_rgb_saturation_and_raw_sum(self):
        raw = np.full((22,16,3),2000,np.uint16)
        raw[4:6,5:8,1] = [[0,100,100],[100,100,100]]
        doc, _ = self.document(raw,polarity="dark",channel="G")
        row = self.post("/api/measure",{"images":[doc]}).json["rows"][0]
        self.assertEqual(row["integrated_density"],500)
        self.assertEqual(row["signal_integrated_density"],6*65535-500)
        self.assertEqual(row["ctcf"],6*2000-500)
        self.assertEqual(row["saturated_pixel_count"],1)
        self.assertAlmostEqual(row["saturation_percentage"],100/6)

    def test_import_uses_membrane_interior_to_choose_polarity(self):
        rng=np.random.default_rng(104)
        y,x=np.mgrid[:180,:230]
        membrane=30000+17*y+rng.normal(0,150,x.shape)
        stripe=sum(np.exp(-((x-center)/14)**4-((y-70)/5)**2) for center in (35,75,115,155,195))
        for outer in (1300,63000):
            for label,signed in (("dark",-14000),("light",14000)):
                with self.subTest(outer=outer,polarity=label):
                    raw=np.full((380,510),outer,dtype=np.uint16)
                    raw[58:238,100:330]=(membrane+signed*stripe).astype(np.uint16)
                    doc,_=self.document(raw)
                    self.assertEqual(doc["meta"]["polarity"],label)

    def test_equal_rgb_offers_gray_without_changing_values(self):
        raw=np.full((22,16,3),1000,np.uint16)
        raw[4:6,5:8,:]=1400
        doc,_=self.document(raw,channel="Gray",correction="global")
        self.assertEqual(doc["meta"]["channels"],["Gray","R","G","B"])
        gray=self.post("/api/measure",{"images":[doc]}).json["rows"][0]
        self.assertEqual(gray["channel"],"Gray")
        for name in ("R","G","B"):
            doc["settings"]["channel"]=name
            row=self.post("/api/measure",{"images":[doc]}).json["rows"][0]
            self.assertEqual(row["mean_gray_value"],gray["mean_gray_value"])
            self.assertEqual(row["corrected_integrated_density"],gray["corrected_integrated_density"])
        raw[-1,-1,1]+=1
        color,_=self.document(raw,channel="G")
        self.assertEqual(color["meta"]["channels"],["R","G","B"])

    def test_image_formats_and_paraboloid(self):
        for fmt, mode in [("PNG","L"),("JPEG","RGB"),("TIFF","L"),("TIFF","RGB")]:
            buffer = BytesIO()
            Image.new(mode,(17,21),19).save(buffer,fmt)
            resp=self.post("/api/import",file=(BytesIO(buffer.getvalue()),"input."+fmt.lower()))
            self.assertEqual(resp.status_code,200,resp.json)
            self.assertEqual(resp.json["bits"],8)
            self.assertEqual(resp.json["format"],fmt)
        raw=np.full((22,16),10,np.uint16)
        raw[4:6,5:8]=210
        doc,_=self.document(raw,correction="global")
        doc["settings"]["algorithm"]="paraboloid"
        row=self.post("/api/measure",{"images":[doc]}).json["rows"][0]
        self.assertGreater(row["corrected_integrated_density"],1170)
        self.assertLessEqual(row["corrected_integrated_density"],1200)

    def test_confirmation_pairing_and_exports(self):
        raw = np.full((22,16),1000,np.uint16)
        raw[4:6,5:8]=1400
        raw[13:15,5:8]=1200
        a, _ = self.document(raw)
        copy, _ = self.document(raw)
        raw[4:6,5:8]=1800
        b, _ = self.document(raw,sample="Mouse B",group="PPE")
        b["bands"][1]["protein_name"]="custom"
        b["bands"][0]["reference_band_id"]="Band 2"
        d=dict(images=[a,copy,b],normalization=dict(target="MANF",reference="GAPDH",control="Control",experimental="PPE",error="sem"))
        result = self.post("/api/measure",d).json
        self.assertEqual([r["fold_change"] for r in result["stats"]["samples"]],[1,2])
        self.assertEqual([r["technical_count"] for r in result["stats"]["samples"]],[2,1])
        self.assertEqual([r["n"] for r in result["stats"]["groups"]],[1,1])
        for ext, signature in [("svg",b"<?xml"),("png",b"\x89PNG"),("pdf",b"%PDF")]:
            response=self.post("/api/export/"+ext,d)
            self.assertEqual(response.status_code,200, response.json)
            self.assertTrue(response.data.startswith(signature))
        response=self.post("/api/export/xlsx",d)
        workbook=load_workbook(BytesIO(response.data))
        self.assertEqual(workbook.sheetnames,["Quantification","参数说明"])
        expected=("protein_name sample_name group_name quantification_method supporting_pixels measured_area "
                  "sample_inferred image channel polarity background_strategy background_algorithm radius "
                  "mean_gray_value integrated_density signal_integrated_density background_mean raw_background_mean "
                  "ctcf pixel_corrected_integrated_density corrected_integrated_density corrected_mean_signal "
                  "saturated_pixel_count saturation_percentage").split()
        table=workbook["Quantification"]
        self.assertEqual([cell.value for cell in table[1]],expected)
        self.assertEqual(table.max_row,7)
        ctcf=expected.index("ctcf")+1
        self.assertEqual(table.cell(2,ctcf).value,2400)
        for index in range(1,8):
            cell=table.cell(index,ctcf)
            self.assertEqual((cell.fill.patternType,cell.fill.fgColor.rgb),("solid","FFFFFF00"))
            self.assertIsNone(table.cell(index,ctcf+1).fill.patternType)
        guide=list(workbook["参数说明"].values)
        self.assertEqual(guide[0],("字段","含义"))
        self.assertEqual([name for name,_ in guide[1:]],expected)
        self.assertTrue(all(meaning for name,meaning in guide[1:]))
        response=self.post("/api/export/csv",d)
        reader=csv.DictReader(StringIO(response.data.decode("utf-8-sig")))
        csv_rows=list(reader)
        self.assertEqual(reader.fieldnames,expected)
        self.assertEqual(len(csv_rows),6)
        self.assertEqual(csv_rows[0]["supporting_pixels"],"")
        self.assertEqual(float(csv_rows[0]["ctcf"]),2400)
        response=self.post("/api/export/fields",{})
        self.assertEqual(list(csv.reader(StringIO(response.data.decode("utf-8-sig")))),[list(row) for row in guide])
        empty=self.post("/api/export/csv",{"images":[]})
        self.assertEqual(list(csv.reader(StringIO(empty.data.decode("utf-8-sig")))),[expected])
        a["confirmed"]=False
        result=self.post("/api/measure",d).json
        self.assertEqual(len(result["rows"]),4)
        self.assertEqual(result["pending"],["raw.tif"])

    def test_gelgenie_real_inference_project_and_mask(self):
        meta=self.post("/api/demo").json
        cfg=dict(channel="Gray",polarity="dark",radius=9,algorithm="rolling",correction="global")
        full=dict(x=0,y=0,width=meta["width"],height=meta["height"])
        self.assertEqual(self.post("/api/detect",dict(id=meta["id"],settings=cfg)).status_code,400)
        self.assertEqual(self.post("/api/detect",dict(id=meta["id"],settings=cfg,region={**full,"x":1})).status_code,400)
        for invalid in (9,1001,10.5):
            self.assertEqual(self.post("/api/detect",dict(id=meta["id"],settings=cfg,region=full,minimum=invalid)).status_code,400)
        response=self.post("/api/detect",dict(id=meta["id"],settings=cfg,region=full,method="gelgenie"))
        self.assertEqual(response.status_code,200,response.json)
        ai=response.json
        self.assertEqual(ai["minimum"],150)
        self.assertEqual(ai["scan_region"],full)
        self.assertEqual([len(l["bands"]) for l in ai["lanes"]],[3,3,3,3,3])
        for lane in ai["lanes"]:
            for b in lane["bands"]:
                self.assertGreaterEqual(b["x"],lane["x"])
                self.assertLessEqual(b["x"]+b["width"],lane["x"]+lane["width"])
        region=ai["lanes"][1]
        scope={k:region[k] for k in ("x","y","width","height")}
        crop=self.post("/api/detect",dict(id=meta["id"],settings=cfg,minimum=20,region=scope,method="gelgenie"))
        self.assertEqual(len(crop.json["bands"]),3,crop.json)
        self.assertEqual(crop.json["region"],scope)
        for b in [*crop.json["bands"],*crop.json["lanes"]]:
            self.assertGreaterEqual(b["x"],scope["x"])
            self.assertGreaterEqual(b["y"],scope["y"])
            self.assertLessEqual(b["x"]+b["width"],scope["x"]+scope["width"])
            self.assertLessEqual(b["y"]+b["height"],scope["y"]+scope["height"])
        response=self.client.get("/api/mask/"+crop.json["mask_id"])
        alpha=np.asarray(Image.open(BytesIO(response.data)))[...,3]
        inside=np.zeros(alpha.shape,dtype=bool)
        inside[scope["y"]:scope["y"]+scope["height"],scope["x"]:scope["x"]+scope["width"]]=True
        self.assertTrue(alpha[inside].any())
        self.assertFalse(alpha[~inside].any())
        lanes=[{**lane,"lane_id":f"Lane {i}"} for i,lane in enumerate(ai["lanes"],1)]
        bands=[{**b,"band_id":f"Band {i}-{j}","parent_lane_id":lane["lane_id"],"quantification_method":"mask"}
               for i,lane in enumerate(lanes,1) for j,b in enumerate(lane.pop("bands"),1)]
        doc=dict(id=meta["id"], name=meta["name"], meta=meta, lanes=lanes,bands=bands,settings=cfg,
                 mask_ids=[ai["mask_id"]],ai=[ai],confirmed=True, undo=[],redo=[],history=[])
        project=dict(images=[doc],normalization={},active=0)
        saved=self.post("/api/project/save",project)
        self.assertEqual(saved.status_code,200,saved.json)
        with ZipFile(BytesIO(saved.data)) as archive:
            params=json.loads(archive.read("project.json"))
            self.assertEqual(len(params["results"]["rows"]),15)
            self.assertTrue(all(r["measured_area"]<=r["area"] for r in params["results"]["rows"]))
        reopened=self.post("/api/project/open",file=(BytesIO(saved.data),"project.wbproj"))
        self.assertEqual(reopened.status_code,200,reopened.json)
        new=reopened.json["state"]["images"][0]
        self.assertNotEqual(new["mask_ids"],doc["mask_ids"])
        self.assertEqual(new["lanes"],lanes)
        self.assertEqual([b["x"] for b in new["bands"]],[b["x"] for b in bands])
        self.assertEqual(len(reopened.json["results"]["rows"]),15)

    def test_single_row_profile_detects_weaker_band_without_creating_a_mask(self):
        y,x=np.mgrid[:75,:320]
        raw=np.full((75,320),54000.0)
        raw+=np.random.default_rng(42).normal(0,80,raw.shape)
        for cx,strength in [(63,17000),(149,4300),(242,11500)]:
            raw-=strength*np.exp(-((x-cx)/20)**4/2-((y-37)/4.8)**2/2)
        doc,_=self.document(raw.astype(np.uint16),polarity="dark")
        region=dict(x=25,y=12,width=260,height=51)
        response=self.post("/api/detect",dict(id=doc["id"],settings=doc["settings"],region=region,method="profile"))
        self.assertEqual(response.status_code,200,response.json)
        profile=response.json
        self.assertEqual(profile["method"],"profile")
        self.assertIsNone(profile["mask_id"])
        self.assertEqual(len(profile["bands"]),3)
        for band,center in zip(profile["bands"],(63,149,242)):
            self.assertEqual(band["source"],"Profile")
            self.assertNotIn("mask_label",band)
            self.assertLess(band["x"],center)
            self.assertGreater(band["x"]+band["width"],center)
            self.assertGreaterEqual(band["supporting_pixels"],150)
        blank,_=self.document(np.full((75,320),54000,np.uint16),polarity="dark")
        self.assertEqual(self.post("/api/detect",dict(id=blank["id"],settings=blank["settings"],
            region=region,method="profile")).status_code,400)

    def test_tighter_band_bounds_keep_core_width_and_mask_support(self):
        signal = np.full((56, 72), 25.0)
        signal[19:31, 12:52] += 38
        labels = np.zeros(signal.shape, np.int32)
        labels[19:31, 12:52] = 1
        labels[11, 25] = 1
        labels[35, 24:39] = 1
        candidate = dict(x=12,y=10,width=40,height=28,mask_label=1,supporting_pixels=480)
        tighten_vertical_bounds(signal, [candidate], labels)
        self.assertEqual((candidate["x"],candidate["width"],candidate["supporting_pixels"]), (12,40,480))
        self.assertGreater(candidate["y"],10)
        self.assertEqual(candidate["y"]+candidate["height"],36)
        retained = labels[candidate["y"]:candidate["y"]+candidate["height"],12:52]
        self.assertGreaterEqual(np.count_nonzero(retained), .99*np.count_nonzero(labels))
        manual_input = dict(x=12,y=20,width=40,height=7)
        uncertain = dict(x=54,y=10,width=16,height=28)
        tighten_vertical_bounds(signal, [manual_input, uncertain])
        self.assertEqual((manual_input["height"], uncertain["height"]), (7,28))

    def test_tall_single_row_preserves_weak_peaks_and_absolute_coordinates(self):
        y,x=np.mgrid[:550,:850]
        centers=(90,200,310,420,530,640,750)
        raw=2400+np.random.default_rng(104).normal(0,5,x.shape)
        for i,center in enumerate(centers):
            strength=650 if i in (1,4) else 2400
            row=275+round((center-420)/60)
            raw+=strength*np.exp(-((x-center)/19)**4-((y-row)/7)**2)
        doc,_=self.document(raw.astype(np.uint16))
        for height in (80,470):
            region=dict(x=20,y=275-height//2,width=810,height=height)
            result=self.post("/api/detect",dict(id=doc["id"],settings=doc["settings"],region=region,method="profile"))
            self.assertEqual(result.status_code,200,result.json)
            scan=result.json["scan_region"]
            self.assertLess(scan["height"],height)
            self.assertEqual(scan["x"],region["x"])
            bands=result.json["bands"]
            self.assertEqual(len(bands),len(centers))
            for center,band in zip(centers,bands):
                self.assertAlmostEqual(band["x"]+band["width"]/2,center,delta=4)
                self.assertAlmostEqual(band["y"]+band["height"]/2,275+round((center-420)/60),delta=4)
                self.assertGreaterEqual(band["supporting_pixels"],150)
            self.assertIsNone(result.json["mask_id"])

        meta=self.post("/api/demo").json
        region=dict(x=25,y=10,width=500,height=88)
        result=self.post("/api/detect",dict(id=meta["id"],settings=doc["settings"] | {"polarity":"dark"},
                                          region=region,method="hybrid"))
        self.assertEqual(result.status_code,200,result.json)
        scan=result.json["scan_region"]
        self.assertGreater(scan["y"],region["y"])
        self.assertEqual(len(result.json["bands"]),5,result.json)
        self.assertTrue(any(b.get("mask_id") for b in result.json["bands"]))
        mask=self.client.get("/api/mask/"+result.json["mask_id"])
        alpha=np.asarray(Image.open(BytesIO(mask.data)))[...,3]
        ys,xs=np.nonzero(alpha)
        self.assertGreaterEqual(ys.min(),scan["y"])
        self.assertLess(ys.max(),scan["y"]+scan["height"])
        self.assertGreaterEqual(xs.min(),region["x"])
        self.assertLess(xs.max(),region["x"]+region["width"])

    def test_adjacent_asymmetric_bands_with_facing_peaks_remain_separate(self):
        y,x=np.mgrid[:54,:700]
        centers=(90,160,230,300,370,440,510,580)
        pixels=np.zeros(x.shape,dtype=float)
        for i,center in enumerate(centers):
            shift=17 if i%2==0 else -17
            band=50*np.exp(-((x-center)/27)**6)+24*np.exp(-((x-center-shift)/6)**2)
            pixels+=band*np.exp(-((y-27)/5)**2)
        bands=band_rectangles(pixels,150)
        self.assertEqual(len(bands),len(centers))
        for center,band in zip(centers,bands):
            self.assertAlmostEqual(band["x"]+band["width"]/2,center,delta=4)
        self.assertTrue(all(a["x"]+a["width"]<=b["x"] for a,b in zip(bands,bands[1:])))

    def test_profile_rejects_vertical_streak_but_keeps_weak_close_bands(self):
        y,x=np.mgrid[:68,:400]
        rng=np.random.default_rng(451)
        image=rng.normal(0,1,x.shape)
        for center,strength in ((65,44),(138,16),(235,40),(320,38)):
            image+=strength*np.exp(-((x-center)/22)**4-((y-33)/5)**2)
        image+=45*np.exp(-((x-186)/4)**4-((y-33)/21)**8)
        bands=band_rectangles(image,150)
        self.assertEqual(len(bands),4)
        for center,band in zip((65,138,235,320),bands):
            self.assertAlmostEqual(band["x"]+band["width"]/2,center,delta=4)

    def test_hybrid_retains_profile_extent_and_preserves_real_model_labels(self):
        profile=[dict(x=x,y=25,width=45,height=15,source="Profile") for x in (20,85)]
        model=[dict(x=x,y=y,width=width,height=10,source="AI",mask_label=i)
               for i,(x,y,width) in enumerate(((33,27,18),(145,26,36),(205,72,30)),1)]
        row=hybrid_row(profile,model)
        self.assertEqual([r["x"] for r in row],[20,85,145])
        self.assertEqual(row[0]["width"],45)
        self.assertEqual(row[0]["mask_label"],1)
        self.assertNotIn("mask_label",row[1])
        self.assertEqual(row[2]["mask_label"],2)

    def test_hybrid_joins_fragments_only_with_substantial_mask_bridge(self):
        def box(x,width,source="Profile",**fields):
            return dict(x=x,y=10,width=width,height=12,source=source,**fields)

        profiles=[box(8,20,supporting_pixels=200),box(30,20,supporting_pixels=210)]
        model=[box(8,42,"AI",mask_label=1)]
        labels=np.zeros((40,72),dtype=int)
        labels[10:22,8:50]=1
        row=hybrid_row(profiles,model,labels)
        self.assertEqual([(b["x"],b["width"],b.get("mask_label")) for b in row],[(8,42,1)])
        self.assertEqual(row[0]["supporting_pixels"],410)
        labels[10:22,28:30]=0
        labels[15,28:30]=1
        self.assertEqual(len(hybrid_row(profiles,model,labels)),2)
        labels[:,28:30]=0
        labels[10:22,30:50]=2
        distinct=[box(8,20,"AI",mask_label=1),box(30,20,"AI",mask_label=2)]
        self.assertEqual([b["mask_label"] for b in hybrid_row(profiles,distinct,labels)],[1,2])

    def test_left_to_right_labels_and_cross_image_normalization(self):
        raw=np.full((22,16),1000,np.uint16)
        raw[4:6,5:8]=1400
        raw[13:15,5:8]=1200
        target,_=self.document(raw)
        reference,_=self.document(raw)
        target["bands"]=target["bands"][:1]
        reference["bands"]=reference["bands"][1:]
        for doc in (target,reference):
            doc["lanes"][0].update(sample_name="Mouse A",group_name="Control")
            for band in doc["bands"]:
                band.update(sample_name="",group_name="")
        target["bands"].append(dict(target["bands"][0],band_id="new middle",protein_name="Other",x=2,width=2))
        project=dict(images=[target,reference],normalization=dict(target="manf",reference="gapdh",control="Control"))
        result=self.post("/api/measure",project).json
        self.assertEqual([(r["band_label"],r["band_id"]) for r in result["rows"][:2]],
                         [("Band 1","new middle"),("Band 2","Band 1")])
        self.assertEqual(result["rows"][1]["sample_name"],"Mouse A")
        self.assertEqual(result["stats"]["samples"],[])
        self.assertTrue(any("跨图像配对" in note for note in result["stats"]["notes"]))
        project["normalization"]["cross_image"]=True
        result=self.post("/api/measure",project).json
        self.assertEqual(result["stats"]["samples"][0]["ratio"],2.0)
        self.assertEqual(result["stats"]["samples"][0]["fold_change"],1.0)
        self.assertEqual(self.post("/api/export/svg",project).status_code,200)
        project["normalization"]["target"]="Unassigned"
        notes=self.post("/api/measure",project).json["stats"]["notes"]
        self.assertIn("请先在条带上填写蛋白名",notes[0])


    def test_mask_adjustment_and_default_lane_sample(self):
        raw = np.full((22,16),1000,np.uint16)
        raw[4:7,5:8] = 1400
        raw[13:15,5:8] = 1200
        doc,_ = self.document(raw,correction="global")
        doc["lanes"][0]["group_name"] = "Ctrl"
        for band in doc["bands"]:
            band.update(sample_name="",group_name="")
        labels = np.zeros(raw.shape,np.int32)
        labels[4:7,5:8] = 1
        labels[4,8] = 2
        mask = uuid4().hex
        np.save(path_for(mask,".npy"),labels,allow_pickle=False)
        first = doc["bands"][0]
        first.update(height=3,mask_id=mask,mask_label=1,quantification_method="mask")
        project = dict(images=[doc],normalization=dict(target="MANF",reference="GAPDH",control="Ctrl"))
        for radius,count in [(-1,1),(0,9),(1,20)]:
            first["mask_radius"] = radius
            result = self.post("/api/measure",project).json
            row = result["rows"][0]
            self.assertEqual((row["area"],row["measured_area"]),(9,count))
            self.assertTrue(row["sample_inferred"])
            self.assertEqual(row["sample_name"],"1")
            self.assertEqual(result["stats"]["groups"][0]["n"],1)
            response = self.client.get(f"/api/mask/{mask}?labels=1&radius={radius}&x=5&y=4&width=3&height=3")
            alpha = np.asarray(Image.open(BytesIO(response.data)))[...,3]
            self.assertEqual(np.count_nonzero(alpha),count)
            self.assertFalse(alpha[4,8])
        np.testing.assert_array_equal(np.load(path_for(mask,".npy")),labels)


    def test_automatic_expression_and_existing_project(self):
        raw=np.full((22,16),1000,np.uint16)
        raw[4:6,5:8]=1400
        raw[13:15,5:8]=1200
        target,_=self.document(raw)
        reference,_=self.document(raw)
        target["bands"]=target["bands"][:1]
        reference["bands"]=reference["bands"][1:]
        target["bands"][0]["protein_name"]="CAS31"
        reference["bands"][0]["protein_name"]="ACTIN1"
        project=dict(images=[target,reference],normalization={})
        result=self.post("/api/measure",project).json["stats"]
        self.assertEqual((result["target"],result["reference"]),("CAS31","ACTIN1"))
        self.assertEqual(result["samples"][0]["ratio"],2.0)
        self.assertFalse(result["fold"])
        self.assertEqual(self.post("/api/export/svg",project).status_code,200)

        project["normalization"]={"target":"","reference":"","cross_image":False}
        saved=self.post("/api/project/save",project)
        restored=self.post("/api/project/open",file=(BytesIO(saved.data),"old.wbproj")).json
        self.assertTrue(restored["state"]["normalization"]["cross_image"])
        self.assertEqual(restored["results"]["stats"]["groups"][0]["n"],1)

        reference["bands"][0]["sample_name"]=""
        project["normalization"]={}
        self.assertEqual(self.post("/api/measure",project).json["stats"]["samples"],[])
        reference["bands"][0]["sample_name"]="Mouse A"
        reference["bands"][0]["protein_name"]="Custom ref"
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["samples"],[])
        self.assertIn("选择内参",stats["notes"][0])
        project["normalization"]["reference"]="Custom ref"
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["samples"][0]["ratio"],2.0)


    def test_expression_style_applies_to_export(self):
        raw=np.full((22,16),1000,np.uint16)
        raw[4:6,5:8]=1400
        raw[13:15,5:8]=1200
        first,_=self.document(raw,sample="Mouse A")
        raw[4:6,5:8]=1800
        second,_=self.document(raw,sample="Mouse B")
        settings=dict(chart_type="bars",error="sem",colors={"Control":"#3d21b0"})
        project=dict(images=[first,second],normalization=settings)
        svg=self.post("/api/export/svg",project)
        self.assertEqual(svg.status_code,200)
        self.assertIn(b"group-1-bar",svg.data)
        self.assertIn(b"group-1-error",svg.data)
        self.assertIn(b"#3d21b0",svg.data)
        settings.update(chart_type="box",error="none")
        svg=self.post("/api/export/svg",project)
        self.assertEqual(svg.status_code,200)
        self.assertIn(b"group-1-box",svg.data)
        self.assertNotIn(b"group-1-error",svg.data)
        for band in second["bands"]:
            band["group_name"]="Z treatment"
        project["groups"]=["Z treatment","Unused","Control"]
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual([group["group"] for group in stats["groups"]],["Z treatment","Control"])
        svg=self.post("/api/export/svg",project)
        self.assertEqual(svg.status_code,200)
        self.assertLess(svg.data.index(b"<!-- Z treatment -->"),svg.data.index(b"<!-- Control -->"))


    def test_cross_image_automatic_lane_numbers_and_conflicts(self):
        raw=np.full((22,20),1000,np.uint16)
        raw[4:6,5:8]=1400
        raw[4:6,12:15]=1800
        raw[13:15,5:8]=1200
        raw[13:15,12:15]=1200
        target,_=self.document(raw)
        reference,_=self.document(raw)
        for doc,index,protein,name in ((target,0,"CAS31","CAS31.tif"),(reference,1,"ACTIN1","ACTIN1.tif")):
            doc["name"]=name
            lane=doc["lanes"][0]
            lane.update(width=8,group_name="Ctrl")
            doc["lanes"].append(dict(lane,lane_id="added lane",x=10,width=8,group_name="Treatment"))
            band=dict(doc["bands"][index],sample_name="",group_name="",protein_name=protein)
            doc["bands"]=[band,dict(band,band_id="added strip",parent_lane_id="added lane",x=12)]
        project=dict(images=[target,reference],normalization={})
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual([r["ratio"] for r in stats["samples"]],[2,4])
        self.assertTrue(any("按泳道自动编号配对" in note for note in stats["notes"]))
        self.assertEqual(self.post("/api/export/svg",project).status_code,200)

        reference["lanes"][1]["group_name"]="Wrong"
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["samples"],[])
        self.assertIn("第 2 条泳道的组别不一致",stats["notes"][0])
        reference["lanes"][1]["group_name"]=""
        self.assertEqual(len(self.post("/api/measure",project).json["stats"]["samples"]),2)

        target["lanes"][1]["sample_name"]="Sample A"
        reference["lanes"][1]["sample_name"]="Sample B"
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["samples"],[])
        self.assertIn("第 2 条泳道的显式样品 ID 不一致",stats["notes"][0])
        target["lanes"][1]["sample_name"]=""
        reference["lanes"][1]["sample_name"]=""

        second_reference,_=self.document(raw)
        second_reference.update(lanes=reference["lanes"],bands=reference["bands"],name="另一张内参")
        project["images"].append(second_reference)
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["samples"],[])
        self.assertIn("多张泳道兼容的内参图",stats["notes"][0])
        project["images"].pop()

        reference["lanes"].append(dict(lane_id="extra blank lane",x=18,y=1,width=1,height=20))
        stats=self.post("/api/measure",project).json["stats"]
        self.assertEqual(stats["samples"],[])
        self.assertIn("泳道数不同",stats["notes"][0])
        reference["lanes"].pop()
        project["normalization"]["cross_image_position"]=False
        self.assertEqual(self.post("/api/measure",project).json["stats"]["samples"],[])


    def test_independent_expression_tests_and_significance(self):
        values={"A0-B0":[1,2,3],"A0-B1":[3,4,5],"A1-B0":[4,5,6],"A1-B1":[8,9,10]}
        def expression(names):
            return dict(target="CAS31",reference="ACTIN1",fold=False,
                groups=[dict(group=name,n=3,mean=np.mean(values[name]),sd=1,sem=1/sqrt(3)) for name in names],
                samples=[dict(group=name,value=v) for name in names for v in values[name]])
        two=expression(("A0-B0","A1-B0"))
        welch=inference(two,{})
        self.assertEqual(welch["method"],"welch")
        self.assertEqual(inference(two,{"test":"none"})["effects"],[])
        self.assertAlmostEqual(welch["effects"][0]["statistic"],-3.6742346141747673)
        self.assertEqual(welch["comparisons"][0]["difference"],-3)
        two["significance"]=welch
        svg=charts(two,{}, "svg")
        self.assertIn(b"sample-point-1",svg)
        self.assertIn(b"significance-1",svg)
        three=expression(("A0-B0","A0-B1","A1-B0"))
        one=inference(three,dict(test="one_way"))
        self.assertAlmostEqual(one["effects"][0]["statistic"],7)
        self.assertEqual(len(one["comparisons"]),3)
        self.assertEqual(one["adjustment"],"Tukey–Kramer")
        factors={name:dict(zip(("a","b"),name.split("-"))) for name in values}
        factorial=inference(expression(values),dict(test="two_way",factors=factors))
        self.assertEqual(len(factorial["effects"]),3)
        np.testing.assert_allclose([effect["statistic"] for effect in factorial["effects"]],[48,27,3])
        self.assertEqual(len(factorial["comparisons"]),6)
        self.assertIn("完整的因素组合",inference(three,dict(test="two_way",factors=factors))["notes"][0])


if __name__ == "__main__":
    unittest.main()
