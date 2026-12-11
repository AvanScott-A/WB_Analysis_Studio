import {t, tr, localize, locale, displayImageName, onLanguageChange} from "./i18n.js";
import {box, within, overlap, fitBox, centeredBox, dragBox, transformChild, union, leftToRight, bandRows, splitLanes, intersection} from "./roi.js";
import "./layout.js";

const $ = id => document.getElementById(id);
const $$ = selector => [...document.querySelectorAll(selector)];
const svg = $("viewport"), scene = $("scene"), stage = $("stage");
const clone = structuredClone;
const plotDefaults={chart_type:"points",error:"sd"};
const defaultPlotTest="welch";
const hexColor=/^#[0-9a-f]{6}$/i;
const blank = () => ({images:[], groups:[], active:0, normalization:{target:"",reference:"",control:"",experimental:"",plot_mode:"auto",...plotDefaults,test:defaultPlotTest,cross_image:true,cross_image_position:true,automatic_roles:true}});
let project = blank(), results = {rows:[], stats:{samples:[],groups:[],notes:[]}, pending:[]};
let mode = "region", selected = [], zoom = 1, pan = {x:0,y:0}, gesture, space = false;
let noticeTimer, calculateTimer, calculateVersion = 0, analyzing = false, busyAI = false;
let measureError=false, plotPending=false, plotError=false;
let dirty = false, singleCanvasROI = null;
let measureRequest, liveRequest, liveTimer;
let defaultPlotColors=[];
let modelAvailable;
let previewVersion=0, previewObject;
let maskPreview, maskPreviewTimer;
const DEFAULT_MINIMUM=150;
const DEFAULT_BACKGROUND_RADIUS=50;
let minimumPreference=DEFAULT_MINIMUM;
const doc = () => project.images[project.active];
const imageRect = () => ({x:0,y:0,width:doc().meta.width,height:doc().meta.height});
const key = r => r.band_id ? "b:"+r.band_id : "l:"+r.lane_id;
const displayId = r => r.band_id || r.lane_id;
function roiLabels(d) {
    const labels=new Map([...d.lanes].sort(leftToRight).map((lane,i)=>[key(lane),"Lane "+(i+1)]));
    for (const row of bandRows(d.bands)) row.bands.forEach((band,i)=>labels.set(key(band),"Band "+(i+1)));
    return labels;
}
function maskRadius(band) {
    return maskPreview && maskPreview.image===doc()?.id && maskPreview.bands.has(band.band_id) ? maskPreview.radius : band.mask_radius || 0;
}
const selectedMaskBands = () => selection().filter(b=>b.mask_id && b.visible);
const visibleMaskBands = () => doc()?.bands.filter(b=>b.mask_id && b.visible) || [];

function syncMaskControl() {
    const bands=selectedMaskBands();
    const radii=new Set(bands.map(maskRadius));
    const mixed=radii.size>1;
    const radius=mixed || !bands.length ? 0 : radii.values().next().value;
    const slider=$("mask-radius"), hint=$("mask-adjustment-hint");
    slider.disabled=!bands.length;
    slider.value=radius;
    $("mask-radius-value").textContent=mixed ? t("混合") : (radius>0 ? "+" : "")+radius+" px";
    const message=bands.length ? tr`已选 ${bands.length} 个 Mask。拖动后应用同一偏移量。`
        : visibleMaskBands().length ? t("请选择一条或多条带 AI Mask 的条带。")
        : t("当前没有 AI Mask。手动画框和仅强度补检只生成矩形。");
    slider.parentElement.title=message;
    hint.hidden=!$("show-mask").checked;
    hint.textContent=message;
}
const roiName = r => r.roi_name ?? (/^(Band|Lane) \d+$/.test(displayId(r)) ? "" : displayId(r));
const displayLabel = (r,labels) => labels.get(key(r))+(roiName(r) ? " · "+roiName(r) : "");
const rois = () => doc() ? [...doc().lanes,...doc().bands] : [];
const selection = () => selected.map(id=>rois().find(r=>key(r)===id)).filter(Boolean);
const roiVisible = r => r.visible && $(r.lane_id ? "show-lanes" : "show-bands").checked &&
    !(r.follows_band && $("show-bands").checked && doc().bands.some(b=>b.visible && b.parent_lane_id===r.lane_id));
const laneFor = b => doc().lanes.find(l=>l.lane_id===b.parent_lane_id);
const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
const num = value => value == null ? "—" : Number(value).toLocaleString("en-US",{maximumFractionDigits:3});
function notify(message,error=false) {
    clearTimeout(noticeTimer);
    $("status").textContent=localize(message);
    $("status").classList.toggle("error",error);
    if (!error) noticeTimer=setTimeout(()=>$("status").textContent=t("就绪"),7500);
}
const fail = error => notify(error.message,true);

async function api(url,data,signal) {
    const config = data === undefined ? {} : {method:"POST",headers:{"X-WB-Studio":"1"},body:data};
    if (data !== undefined && !(data instanceof FormData)) {
        config.headers["Content-Type"]="application/json";
        config.body=JSON.stringify(data);
    }
    const response=await fetch(url,{...config,signal});
    const json=response.headers.get("content-type")?.includes("application/json");
    if (!response.ok) {
        const detail=json ? await response.json() : {error:t("请求失败 · HTTP ")+response.status};
        const error=new Error(localize(detail.error));
        error.code=detail.code;
        throw error;
    }
    return json ? response.json() : response.blob();
}

function fileBody(file) {
    const body=new FormData();
    body.set("file",file);
    return body;
}

function addImage(meta) {
    const source=[doc(),...project.images.slice().reverse()].find(image=>
        image?.lanes.some(lane=>laneGroup(image,lane)));
    const inherited_groups=source ? source.lanes.map(lane=>laneGroup(source,lane)) : [];
    project.images.push({inherited_groups,id:meta.id, name:meta.name, original_name:meta.name, meta, lanes:[], bands:[], mask_ids:[], ai:[],
        confirmed:false, constrain:true, undo:[], redo:[], history:[], detection_minimum:minimumPreference,
        display:{view:"original",low:0,high:100,invert:false,rgb:meta.channels[0]==="R"},
        settings:{channel:meta.channels[0],polarity:meta.polarity,ceiling:null,radius:DEFAULT_BACKGROUND_RADIUS,algorithm:"rolling",correction:"global"}});
    dirty=true;
    switchImage(project.images.length-1);
    notify(tr`已导入 ${displayImageName(meta.name)}。自动选择${meta.polarity==="dark" ? t("暗条带") : t("亮条带")}，可在右侧调整。`);
}

function snapshot(d) {
    return clone({lanes:d.lanes,bands:d.bands,constrain:d.constrain,confirmed:d.confirmed,
        confirmation_source:d.confirmation_source ?? null,manual_row_id:d.manual_row_id ?? null,
        detection_row_id:d.detection_row_id ?? null,pending_row_protein:d.pending_row_protein ?? "",
        row_regions:d.row_regions ?? {}});
}

function derive(d) {
    d.lanes.sort(leftToRight);
    for (const lane of d.lanes) {
        const children=d.bands.filter(b=>b.parent_lane_id===lane.lane_id);
        if (lane.follows_band && children.length>1) lane.follows_band=false;
    }
    const distribution=project.sample_groups;
    if (distribution && (!distribution.length || d.lanes.length<=distribution.length)) {
        if (!distribution.length && d.lanes.length && project.groups?.length) {
            setSampleDistribution(balancedDistribution(d.lanes.length,project.groups));
        } else applySampleDistribution(d,distribution);
    } else {
        d.lanes.forEach((lane,index)=>{
            const group=d.inherited_groups?.[index];
            if (group && lane.group_name===undefined && !laneGroup(d,lane)) lane.group_name=group;
        });
    }
    d.bands.sort(leftToRight);
    for (const l of d.lanes) l.child_band_ids=d.bands.filter(b=>b.parent_lane_id===l.lane_id).map(b=>b.band_id);
    for (const b of d.bands) {
        b.area=b.width*b.height;
        if (b.protein_inherited) b.protein_name=imageProtein(d);
    }
}

function log(d,action,before,after) {
    const old=new Map([...before.lanes,...before.bands].map(r=>[key(r),r]));
    const next=new Map([...after.lanes,...after.bands].map(r=>[key(r),r]));
    const changes=[];
    for (const k of new Set([...old.keys(),...next.keys()])) {
        const a=old.get(k), b=next.get(k), r=b || a;
        if (JSON.stringify(a)===JSON.stringify(b)) continue;
        changes.push({roi_id:displayId(r),parent_lane_id:r.parent_lane_id || r.lane_id,
            band_id:r.band_id || null,before:a || null,after:b || null});
    }
    d.history.push({action,time:new Date().toISOString(),changes});
}

function commit(action,before,keepConfirmation=false,groupChange=null) {
    const d=doc();
    derive(d);
    if (JSON.stringify(before)===JSON.stringify(snapshot(d)) && !groupChange) return;
    if (!keepConfirmation) {
        d.confirmed=!!d.bands.length;
        d.confirmation_source=d.confirmed ? "Manual" : null;
    }
    const after=snapshot(d);
    d.undo.push({action,before,after,...(groupChange && {groupChange})});
    d.redo=[];
    log(d,action,before,after);
    dirty=true;
    draw();
    scheduleMeasure();
    if (d.settings.correction==="local" && d.display.view!=="original") updateRaster();
    return true;
}

function replay(redo) {
    const d=doc();
    if (!d) return;
    const from=redo ? d.redo : d.undo, to=redo ? d.undo : d.redo;
    const change=from.pop();
    if (!change) return;
    const before=snapshot(d);
    const state=clone(redo ? change.after : change.before);
    Object.assign(d,state,{row_regions:state.row_regions ?? {}});
    if (change.groupChange) {
        const {before:prior,after:next}=change.groupChange;
        const expected=redo ? prior : next;
        if (JSON.stringify(project.sample_groups)===JSON.stringify(expected)) setSampleDistribution(redo ? next : prior);
    }
    derive(d);
    to.push(change);
    log(d,(redo ? "恢复 · " : "撤销 · ")+change.action,before,snapshot(d));
    dirty=true;
    selected=[];
    draw();
    scheduleMeasure();
    if (d.settings.correction==="local" && d.display.view!=="original") updateRaster();
}

function makeLane(rect,id,source="Manual") {
    return {...box(rect),lane_id:id,visible:true,locked:false,source,child_band_ids:[]};
}

function makeBand(rect,id,parent,source="Manual") {
    return {...box(rect),band_id:id,parent_lane_id:parent,area:rect.width*rect.height,visible:true,locked:false,
        source,protein_name:"",sample_name:"",group_name:"",reference_band_id:"",quantification_method:"rectangle",
        ...(rect.standard_size ? {standard_size:true} : {}),
        ...(rect.detected_rect ? {detected_rect:box(rect.detected_rect)} : {}),
        ...(rect.signal_center ? {signal_center:rect.signal_center} : {}),
        ...(rect.rectangle_review ? {rectangle_review:true} : {}),
        ...(rect.supporting_pixels ? {supporting_pixels:rect.supporting_pixels} : {}),
        ...(rect.mask_id ? {mask_id:rect.mask_id,mask_label:rect.mask_label} : {})};
}

function nextId(type) {
    const d=doc(), records=type==="Band" ? d.bands : d.lanes;
    const used=new Set(records.map(displayId));
    let i=1;
    while (used.has(type+" "+i)) i++;
    return type+" "+i;
}

function switchImage(index) {
    project.active=index;
    singleCanvasROI=null;
    maskPreview=null;
    clearTimeout(maskPreviewTimer);
    maskPreviewTimer=null;
    selected=$("show-mask").checked ? visibleMaskBands().map(key) : [];
    mode=selected.length ? "select" : "region";
    $("show-lanes").checked=false;
    $("manual-draw-type").value="nested";
    if (doc()) derive(doc());
    fit();
    syncFields();
    updateRaster();
    draw();
}

function fit() {
    if (!doc()) return;
    const width=stage.clientWidth, height=stage.clientHeight, rect=imageRect();
    zoom=Math.min((width-44)/rect.width,(height-44)/rect.height);
    pan={x:(width-rect.width*zoom)/2,y:(height-rect.height*zoom)/2};
    position();
}

function position() {
    scene.setAttribute("transform",`translate(${pan.x} ${pan.y}) scale(${zoom})`);
    $("zoom-label").textContent=doc() ? Math.round(zoom*100)+"%" : "—";
    overlays();
}

function zoomAt(factor,x=stage.clientWidth/2,y=stage.clientHeight/2) {
    if (!doc()) return;
    const next=Math.max(0.012,Math.min(32,zoom*factor));
    pan={x:x-(x-pan.x)*next/zoom,y:y-(y-pan.y)*next/zoom};
    zoom=next;
    position();
}

function svgElement(name, attributes={}) {
    const element=document.createElementNS(svg.namespaceURI,name);
    for (const [k,v] of Object.entries(attributes)) element.setAttribute(k,v);
    return element;
}

function sizeImage(element, href) {
    if (!href || !doc()) {
        element.removeAttribute("href");
        return;
    }
    if (element.getAttribute("href")!==href) element.setAttribute("href",href);
    element.setAttribute("width",doc().meta.width);
    element.setAttribute("height",doc().meta.height);
}

async function updateRaster() {
    const d=doc();
    if (!d) return;
    const version=++previewVersion;
    if (previewObject) URL.revokeObjectURL(previewObject);
    previewObject=null;
    const view=d.display.view;
    const path="/api/image/"+d.id+"?";
    const makeURL=kind=>path+new URLSearchParams({...d.settings,...d.display,ceiling:d.settings.ceiling ?? "",
        channel:kind==="original" && d.display.rgb ? "Composite" : d.settings.channel,view:kind});
    const raster=$("raster");
    const local=view!=="original" && d.settings.correction==="local" && d.bands.length;
    sizeImage(raster,makeURL(view==="compare" || local ? "original" : view));
    sizeImage($("comparison"),view==="compare" && !local ? makeURL("corrected") : null);
    const half=d.meta.width/2;
    const fields=[["x",half],["width",half],["height",d.meta.height]];
    for (const [k,v] of fields) $("compare-rect").setAttribute(k,v);
    for (const [k,v] of [["x1",half],["x2",half],["y2",d.meta.height]]) $("compare-edge").setAttribute(k,v);
    $("compare-edge").style.display=view==="compare" ? "" : "none";
    if (!local) return;
    try {
        const blob=await api("/api/local-preview/"+d.id,{settings:d.settings,display:d.display,bands:d.bands,
            view:view==="compare" ? "corrected" : view});
        if (version!==previewVersion) return;
        previewObject=URL.createObjectURL(blob);
        sizeImage(view==="compare" ? $("comparison") : raster,previewObject);
    } catch (error) {
        if (version===previewVersion) fail(error);
    }
}

function overlays() {
    const layer=$("overlays");
    layer.replaceChildren();
    const masks=$("masks");
    if (!doc()) {
        masks.replaceChildren();
        delete masks.dataset.keys;
        return;
    }
    const labels=roiLabels(doc());
    const selectedParent=new Set(selection().map(r=>r.parent_lane_id).filter(Boolean));
    const grouped=new Map();
    const adjusted=new Map();
    if ($("show-mask").checked) {
        for (const b of doc().bands.filter(b=>b.mask_id && b.visible)) {
            const radius=maskRadius(b);
            if (radius) {
                if (!adjusted.has(b.mask_id)) adjusted.set(b.mask_id,[]);
                adjusted.get(b.mask_id).push({labels:b.mask_label,radius,...box(b)});
                continue;
            }
            if (!grouped.has(b.mask_id)) grouped.set(b.mask_id,new Set());
            grouped.get(b.mask_id).add(b.mask_label);
        }
    }
    const maskKeys=[...grouped].map(([id,labels])=>id+"?labels="+[...labels].join(","));
    for (const [id,bands] of adjusted) {
        for (let start=0;start<bands.length;start+=32) {
            const batch=bands.slice(start,start+32);
            const params=new URLSearchParams();
            if (batch.length===1) {
                for (const [name,value] of Object.entries(batch[0])) params.set(name,value);
            } else {
                for (const band of batch) params.append("adjust",Object.values(band).join(","));
            }
            maskKeys.push(id+"?"+params);
        }
    }
    if (masks.dataset.keys!==maskKeys.join()) {
        masks.dataset.keys=maskKeys.join();
        masks.replaceChildren(...maskKeys.map(mask=>{
            const image=svgElement("image");
            sizeImage(image,"/api/mask/"+mask);
            return image;
        }));
    }
    for (const r of rois()) {
        const lane=!!r.lane_id, id=key(r), active=selected.includes(id);
        if (!roiVisible(r)) continue;
        const stroke=active ? "roi-selected" : lane && selectedParent.has(r.lane_id) ? "roi-parent" : lane ? "roi-lane" : "roi-band";
        const geometry=box(r);
        const hit=svgElement("rect",{...geometry,"data-roi":id,class:"roi-fill"+(r.locked ? " roi-locked" : "")});
        layer.append(hit,svgElement("rect",{...geometry,class:"roi-border "+stroke}));
        const nearLaneTitle=!lane && roiVisible(laneFor(r)) && Math.abs(r.y-laneFor(r).y)*zoom<15;
        const labelY=nearLaneTitle ? r.y+r.height+12/zoom : r.y-4/zoom;
        const label=svgElement("text",{class:"roi-label",x:r.x+2/zoom,y:labelY,"font-size":11/zoom});
        label.style.fill=active ? "var(--active)" : lane ? "var(--lane)" : "var(--band)";
        label.style.strokeWidth=(3/zoom)+"px";
        label.textContent=displayLabel(r,labels)+(r.locked ? " 🔒" : "");
        layer.append(label);
        if (!active || r.locked || mode!=="select") continue;
        const size=7/zoom;
        const points=[["nw",0,0],["n",.5,0],["ne",1,0],["e",1,.5],["se",1,1],["s",.5,1],["sw",0,1],["w",0,.5]];
        for (const [edge,px,py] of points) {
            const handle=svgElement("rect",{"data-roi":id,"data-edge":edge,class:"roi-handle",
                x:r.x+px*r.width-size/2,y:r.y+py*r.height-size/2,width:size,height:size});
            handle.style.cursor=edge+"-resize";
            layer.append(handle);
        }
    }
    const region=mode==="region" && gesture?.draft ? gesture.draft : doc().detection_region;
    if (region) layer.append(svgElement("rect",{...region,id:"ai-region-frame",class:"roi-border roi-region"}));
    if (gesture?.kind==="marquee" && gesture.draft) {
        layer.append(svgElement("rect",{...gesture.draft,class:"roi-border roi-marquee"}));
    }
    if (gesture?.draft && mode==="manual") {
        if (manualType()!=="band" && $("manual-lane-count").valueAsNumber>1) {
            layer.append(svgElement("rect",{...gesture.draft,class:"roi-border roi-draft-frame"}));
        }
        for (const {lane,band} of manualROIs(gesture.draft).areas) {
            if (lane && !band) layer.append(svgElement("rect",{...lane,class:"roi-border roi-draft roi-lane"}));
            if (band) layer.append(svgElement("rect",{...band,class:"roi-border roi-draft roi-band"}));
        }
    }
}

function paintModes() {
    for (const kind of ["select","manual","region"]) $("mode-"+kind).classList.toggle("active",mode===kind);
    stage.classList.toggle("draw",mode!=="select");
    $("manual-roi-settings").hidden=mode!=="manual";
    const type=manualType();
    $("manual-lane-settings").hidden=type==="band";
    $("manual-count-label").textContent=type==="lane" ? t("泳道数") : t("条带数");
    $("manual-roi-help").textContent={
        nested:t("拖框圈住条带。数量大于 1 时，从左到右等分，每个框对应一个样品。"),
        lane:t("拖一个大框，从左到右生成独立泳道。"),
        band:t("横跨多个泳道拖框，每个相交的泳道内各生成一个条带。"),
    }[type];
}

function draw() {
    const d=doc();
    $("empty-view").hidden=!!d;
    $("image-info").textContent=d ? tr`${displayImageName(d.name)} · ${d.meta.width} × ${d.meta.height} px · ${d.meta.bits} bit/通道 · ${d.meta.format}` : t("导入单页 TIFF、PNG 或 JPEG");
    const automatic=d?.confirmation_source==="Hybrid" ? t("单排自动定量") : d?.confirmation_source==="Profile" ? t("补检自动定量")
        : d?.confirmation_source==="AI" ? t("AI 自动定量") : t("ROI 已确认");
    $("roi-status").textContent=d?.confirmed ? automatic
        : d?.bands.length ? t("等待确认") : d ? t("等待绘制条带") : t("无图像");
    $("roi-status").classList.toggle("confirmed",!!d?.confirmed);
    $("constrain").checked=d?.constrain ?? true;
    $("confirm-roi").disabled=!d?.bands.length || d.confirmed;
    const row=d ? rowForEqualization(d) : [];
    $("detect").disabled=!d?.detection_region || busyAI;
    $("equalize-row").disabled=busyAI || row.length<2;
    $("detect-lane").disabled=!selection().some(r=>r.lane_id) || busyAI;
    $("mode-region").disabled=!d || busyAI;
    $("clear-region").disabled=!d?.detection_region || busyAI;
    $("replace-region").disabled=!d?.detection_region || busyAI;
    $("replace-region").checked=!!d?.replace_region;
    $("minimum").disabled=$("minimum-slider").disabled=busyAI;
    $("detect-method").disabled=busyAI;
    const sizes=new Map();
    for (const band of row) {
        const key=`${band.width} × ${band.height} px`;
        sizes.set(key,(sizes.get(key) || 0)+1);
    }
    const sizeNote=sizes.size===1 ? tr` · 本排矩形：${sizes.keys().next().value}`
        : sizes.size>1 ? tr` · 本排有 ${sizes.size} 种矩形尺寸` : "";
    const reviewNote=row.some(b=>b.rectangle_review && !b.geometry_edited) ? t(" · 请复核可能盖到相邻信号或未包住整条带的框。") : "";
    $("detect-region-info").textContent=(d?.detection_region
        ? tr`检测框 · (${d.detection_region.x}, ${d.detection_region.y}) · ${d.detection_region.width} × ${d.detection_region.height} px`
            +(d.scan_region?.height<d.detection_region.height ? tr` · 实际识别行高 ${d.scan_region.height} px` : "")
        : t("在图像上拖框，松开鼠标后自动识别。"))+sizeNote+reviewNote;
    $("undo").disabled=!d?.undo.length;
    $("redo").disabled=!d?.redo.length;
    $("clear").disabled=!rois().length;
    $("save").disabled=!project.images.length;
    syncMaskControl();
    paintModes();
    renderTree();
    renderSelection();
    renderResults();
    overlays();
}

function dots(r) {
    return r.band_id ? "band-dot" : "lane-dot";
}

function treeItem(r,labels) {
    const active=selected.includes(key(r));
    const parent=selection().some(b=>b.parent_lane_id===r.lane_id && !!r.lane_id);
    const label=displayLabel(r,labels)+(r.protein_name ? " · "+r.protein_name : "")+(r.locked ? t(" · 锁定") : "");
    return `<button class="tree-button ${r.band_id?"band":""} ${active?"active":""} ${parent?"parent-active":""}" data-tree="${esc(key(r))}"><i class="${dots(r)}"></i><span>${esc(label)}</span></button>`;
}

function groupNames() {
    const assigned=project.images.flatMap(d=>[...d.lanes,...d.bands]).map(r=>r.group_name?.trim()).filter(Boolean);
    return [...new Set([...(project.groups || []),...assigned])];
}

function laneGroup(d,lane) {
    if (lane.group_name) return lane.group_name;
    const bands=new Set(d.bands.filter(b=>b.parent_lane_id===lane.lane_id && b.group_name).map(b=>b.group_name));
    return bands.size===1 ? [...bands][0] : "";
}

function assignLaneGroup(d,lane,group) {
    lane.group_name=group;
    for (const b of d.bands.filter(b=>b.parent_lane_id===lane.lane_id)) b.group_name="";
}

const laneAssignments = image => [...image.lanes].sort(leftToRight).map(lane=>laneGroup(image,lane));

function applySampleDistribution(d,distribution) {
    // A missed lane can shift later ranks. Wait until the number of lanes matches.
    if (d.lanes.length!==distribution.length) return;
    [...d.lanes].sort(leftToRight).forEach((lane,i)=>{
        if ((lane.group_name || "")!==distribution[i] || lane.group_name===undefined && laneGroup(d,lane)!==distribution[i]) {
            assignLaneGroup(d,lane,distribution[i]);
        }
    });
}

function setSampleDistribution(distribution) {
    project.sample_groups=[...distribution];
    for (const image of project.images) applySampleDistribution(image,distribution);
}

function restoreLegacySampleDistribution() {
    if (project.sample_groups) return false;
    const assignments=project.images.map(laneAssignments);
    const source=assignments.sort((a,b)=>b.filter(Boolean).length-a.filter(Boolean).length || b.length-a.length)[0];
    if (!source?.some(Boolean)) return false;
    const comparable=assignments.filter(row=>row.length===source.length);
    if (comparable.some(row=>row.some((group,i)=>group && group!==source[i]))) return false;
    setSampleDistribution(source);
    return true;
}

function commitLaneDistribution(action,before) {
    const d=doc(), previous=project.sample_groups;
    if (previous?.length && previous.length!==d.lanes.length) return commit(action,before,true);
    const prior=previous?.length ? previous : laneAssignments(before);
    const next=laneAssignments(d);
    setSampleDistribution(next);
    const change=JSON.stringify(prior)===JSON.stringify(next) ? null : {before:prior,after:next};
    return commit(action,before,true,change);
}

const imageProtein = d => d.name.startsWith("模拟示例") ? "" : d.name.replace(/\.(tiff?|png|jpe?g)$/i,"").trim();
const centerY = band => band.y+band.height/2;
const centerX = band => band.x+band.width/2;
const bandEvidence = band => band.geometry_edited ? band : band.detected_rect || band;
const sameBandRow = (a,b) => Math.abs(centerY(a)-centerY(b))<=Math.max(3,.75*Math.min(a.height,b.height));
const inRegion = (band,region) => !!region && band.x+band.width/2>=region.x &&
    band.x+band.width/2<region.x+region.width && centerY(band)>=region.y && centerY(band)<region.y+region.height;
const rowBands = (d,region=d.scan_region || d.detection_region) =>
    d.detection_lane ? [] : d.bands.filter(b=>inRegion(b,region));

function rowForEqualization(d) {
    const rows=bandRows(d.bands);
    const picked=new Set(selection().filter(band=>band.band_id).map(band=>band.manual_row_id || ""));
    if (picked.size>1) return [];
    if (picked.size===1) return rows.find(row=>picked.has(row.id))?.bands ?? [];
    return rows.find(row=>row.id===d.detection_row_id)?.bands ?? (rows.length===1 ? rows[0].bands : []);
}

function middleRectangle(rectangles) {
    const byArea=[...rectangles].sort((a,b)=>a.width*a.height-b.width*b.height);
    return byArea[Math.floor((byArea.length-1)/2)];
}

function centeredBandBox(rect, center, width, height, boundary) {
    const anchor=center ? {...center,width:0,height:0} : rect;
    return centeredBox(anchor,width,height,boundary);
}

async function findBandCenters(d,rectangles,before,allowFallback=false) {
    const settings=JSON.stringify(d.settings);
    let centers;
    try {
        const response=await api("/api/band-centers",{id:d.id,settings:d.settings,rectangles:rectangles.map(box)},
            allowFallback ? AbortSignal.timeout(800) : undefined);
        if (!Array.isArray(response.centers) || response.centers.length!==rectangles.length) {
            throw new Error(t("灰度定位返回了无效结果。"));
        }
        centers=response.centers;
    } catch (error) {
        if (!allowFallback) throw error;
        centers=null;
    }
    if (doc()!==d || JSON.stringify(snapshot(d))!==JSON.stringify(before) || JSON.stringify(d.settings)!==settings) {
        throw new Error(t("定位期间图像、参数或 ROI 已更改，请重试。"));
    }
    return centers;
}

function equalizeBandSizes(d,bands,template,region=null,centers=new Map()) {
    if (!template) return {changed:0,blocked:0};
    const {width,height}=template;
    const evidence=new Map(d.bands.map(b=>[b,box(bandEvidence(b))]));
    let changed=0,blocked=0;
    for (const band of bands) {
        const lane=laneFor(band);
        const own=evidence.get(band);
        const fitsRegion=region && width<=region.width && height<=region.height && inRegion(own,region);
        const boundary=lane.locked && d.constrain ? lane : fitsRegion ? region : imageRect();
        const center=centers.has(band) ? centers.get(band) : !band.geometry_edited && band.signal_center;
        const next=centeredBandBox(own,center,width,height,boundary);
        if (Object.keys(next).every(key=>next[key]===band[key])) continue;
        if (band.locked || width>boundary.width || height>boundary.height) {
            blocked++;
            continue;
        }
        band.rectangle_review=!within(own,next) || [...evidence].some(([peer,rect])=>peer!==band && overlap(next,rect));
        if (band.source!=="Manual") {
            band.detected_rect ??= own;
            band.standard_size=true;
        }
        Object.assign(band,next);
        if (!lane.locked) Object.assign(lane,union([lane,band]));
        changed++;
    }
    return {changed,blocked};
}

function rememberRowRegion(d,id,region) {
    if (!id || !region) return;
    d.row_regions ??= {};
    d.row_regions[id] ??= box(region);
}

function chooseRowFromBands(bands) {
    return bandRows(bands).filter(row=>row.id).sort((a,b)=>b.bands.length-a.bands.length)[0]?.id;
}

function nameForNewBand(d,related,useImageDefault=false) {
    const useDefault=related.length ? related.some(b=>b.protein_inherited) : useImageDefault || !d.bands.length;
    const name=d.pending_row_protein || rowProtein(related) || (useDefault ? imageProtein(d) : "");
    return {name,inherited:useDefault && !d.pending_row_protein && name===imageProtein(d)
        && related.every(b=>b.protein_name!==name || b.protein_inherited!==false)};
}

function layoutSources() {
    return project.images.flatMap(image=>{
        const rows=[], used=new Set();
        const regions=[image.detection_region,...[...(image.ai || [])].reverse().map(run=>run.region)].filter(Boolean);
        const bounds={x:0,y:0,width:image.meta.width,height:image.meta.height};
        const original=image.display || {};
        const preview=new URLSearchParams({
            channel:original.rgb ? "Composite" : image.settings.channel, view:"original",
            low:original.low ?? 0, high:original.high ?? 100, invert:!!original.invert,
        });
        const add=(crop,bands,kind,rowId="",legacyCrop=crop)=>{
            const detected=new Set(bands.map(band=>band.parent_lane_id));
            const centers=detected.size===bands.length ? bands.map(band=>({
                x:band.x+band.width/2,y:band.y+band.height/2,width:band.width,height:band.height,lane:band.parent_lane_id,
            })) : [];
            const lanes=image.lanes.filter(l=>(!detected.size || detected.has(l.lane_id)) &&
                l.x+l.width/2>=crop.x && l.x+l.width/2<crop.x+crop.width)
                .sort(leftToRight).map(l=>({center:l.x+l.width/2,group:laneGroup(image,l),lane:l.lane_id}));
            const imageKey=image.layout_key || image.id;
            const legacyKey=[imageKey,legacyCrop.x,legacyCrop.y,legacyCrop.width,legacyCrop.height].join(":");
            const key=rowId ? `${imageKey}:row:${rowId}` : legacyKey;
            if (rows.some(row=>row.key===key)) return;
            rows.push({key,legacyKey,name:image.name,protein:rowProtein(bands),
                crop:box(crop),bounds,lanes,centers,bandBoxes:bands.map(box),
                pivot:{x:crop.x+crop.width/2,y:crop.y+crop.height/2},
                kind,url:"/api/image/"+image.id+"?"+preview});
            bands.forEach(band=>used.add(band.band_id));
        };
        for (const {id,bands} of bandRows(image.bands)) {
            if (!id) continue;
            const area=union(bands);
            const padded={x:area.x-4,y:area.y-4,width:area.width+8,height:area.height+8};
            const registered=image.row_regions?.[id];
            const original=registered || regions.find(region=>bands.some(band=>inRegion(band,region)) &&
                image.bands.every(band=>!band.manual_row_id || band.manual_row_id===id || !inRegion(band,region)));
            const legacyCrop=intersection(original || padded,bounds);
            const crop=original ? intersection(union([original,area]),bounds) : legacyCrop;
            if (crop) add(crop,bands,original ? "AI 框选区域" : "条带框范围",id,legacyCrop || crop);
        }
        for (const [index,region] of regions.entries()) {
            const crop=intersection(region,bounds);
            if (!crop) continue;
            const bands=image.bands.filter(b=>!used.has(b.band_id) && inRegion(b,crop));
            if (bands.length || (index===0 && image.detection_region && !image.bands.length)) {
                add(crop,bands,"AI 框选区域");
            }
        }
        const remaining=new Map();
        for (const band of image.bands.filter(b=>!used.has(b.band_id))) {
            const key=band.manual_row_id || band.protein_name || "";
            if (!remaining.has(key)) remaining.set(key,[]);
            remaining.get(key).push(band);
        }
        for (const bands of remaining.values()) {
            const area=union(bands);
            const margin=4;
            const crop=intersection({x:area.x-margin,y:area.y-margin,width:area.width+2*margin,height:area.height+2*margin},bounds);
            if (crop) add(crop,bands,"条带框范围");
        }
        return rows.sort((a,b)=>a.crop.y-b.crop.y);
    });
}

let blotLayoutWindow, blotGroupSignature;
const blotGroupState=()=>JSON.stringify(project.images.map(image=>[image.id,
    image.lanes.map(lane=>[lane.lane_id,lane.group_name]),
    image.bands.map(band=>[band.band_id,band.parent_lane_id,band.group_name,band.manual_row_id,band.protein_name])]));

function postBlotLayout(groupsOnly=false) {
    if (!blotLayoutWindow || blotLayoutWindow.closed) return;
    const signature=blotGroupState();
    if (groupsOnly && signature===blotGroupSignature) return;
    blotGroupSignature=signature;
    blotLayoutWindow.postMessage({type:"wb-blot-layout-data",rows:layoutSources(),layout:project.figure_layout},location.origin);
}

$("open-blot-layout").onclick=()=>{
    if (!project.images.length) return notify(t("请先导入图像。"),true);
    if (blotLayoutWindow && !blotLayoutWindow.closed) {
        blotLayoutWindow.focus();
        postBlotLayout();
        return;
    }
    blotLayoutWindow=window.open("/blot-layout","wb-blot-layout","popup,width=1390,height=900");
    if (!blotLayoutWindow) notify(t("请允许 Studio 打开条带排版窗口。"),true);
};
window.addEventListener("message",event=>{
    if (event.origin!==location.origin || event.source!==blotLayoutWindow) return;
    if (event.data?.type==="wb-blot-layout-request") {
        postBlotLayout();
    }
    if (event.data?.type==="wb-blot-layout-save") {
        for (const image of project.images) image.layout_key ||= image.id;
        project.figure_layout=event.data.layout;
        dirty=true;
    }
});

function rowProtein(bands) {
    const names=new Set(bands.map(b=>(b.protein_name || "").trim()).filter(Boolean));
    return names.size===1 ? [...names][0] : "";
}

function laneSample(d,lane) {
    if (lane.sample_name) return lane.sample_name;
    const ids=new Set(d.bands.filter(b=>b.parent_lane_id===lane.lane_id && b.sample_name).map(b=>b.sample_name));
    return ids.size===1 ? [...ids][0] : "";
}

function syncBatchFields(d) {
    const samples=$("lane-sample-names");
    samples.disabled=!d?.lanes.length;
    if (document.activeElement!==samples) {
        const ids=d?.lanes.map((lane,i)=>laneSample(d,lane) || String(i+1)) || [];
        samples.value=ids.join(", ");
        samples.placeholder=ids.length ? tr`填写 ${ids.length} 个 ID，逗号或换行分隔` : t("识别泳道后可批量填写");
    }
}

function renderProteinRows(d) {
    const list=$("protein-row-list");
    if (list.contains(document.activeElement)) return;
    const rows=d ? bandRows(d.bands).map(row=>({id:row.id,name:rowProtein(row.bands),top:row.top})) : [];
    const region=d?.detection_region;
    if (region && !d.detection_lane && !d.detection_row_id && !busyAI && !rowBands(d).length) {
        const top=2*region.y+region.height;
        const after=rows.findIndex(row=>row.top>top);
        rows.splice(after<0 ? rows.length : after,0,{name:d.pending_row_protein || "",pending:true});
    }
    const signature=JSON.stringify([locale(),rows.map(({id,name,pending})=>[id,name,pending])]);
    if (list.dataset.signature===signature) return;
    list.dataset.signature=signature;
    list.innerHTML=rows.map(({id,name,pending},i)=>{
        const label=tr`第 ${i+1} 排蛋白名`;
        const attributes=pending ? "data-pending-protein" : `data-protein-row="${esc(id)}"`;
        return `<label class="field">${label}<input ${attributes} list="protein-options" value="${esc(name)}"
            placeholder="${t("填写蛋白名以用于统计和排版")}"></label>`;
    }).join("");
}

function renderTree() {
    postBlotLayout(true);
    $("images").innerHTML=project.images.map((d,i)=>{
        const name=esc(displayImageName(d.name));
        return tr`<div class="image-row"><button class="tree-button image-name ${i===project.active?"active":""}" data-image="${i}" title="${name}"><span>${name}</span></button>
        <button type="button" data-rename-image="${i}" aria-label="重命名 ${name}" title="重命名">✎</button>
        <button type="button" data-delete-image="${i}" aria-label="删除 ${name}" title="从项目移除">×</button></div>`;
    }).join("")
        || t("<p>等待导入图像</p>");
    const d=doc();
    renderProteinRows(d);
    syncBatchFields(d);
    const groups=groupNames();
    $("sample-group-list").innerHTML=groups.map(name=>{
        const count=d?.lanes.filter(l=>laneGroup(d,l)===name).length || 0;
        return tr`<div class="sample-group-row"><input data-group-name="${esc(name)}" aria-label="编辑组名 ${esc(name)}" value="${esc(name)}">
            <input data-group-size="${esc(name)}" aria-label="${esc(name)} 样品数" title="当前图像的样品数" type="number" min="0"
            max="${d?.lanes.length || 0}" value="${count}" ${d?.lanes.length ? "" : "disabled"}>
            <button type="button" data-remove-group="${esc(name)}" aria-label="删除分组 ${esc(name)}" title="删除分组">×</button></div>`;
    }).join("");
    const sampleLanes=d?.lanes || [];
    const unassigned=sampleLanes.filter(l=>!laneGroup(d,l)).length;
    const expected=project.sample_groups?.length;
    const mismatch=expected && sampleLanes.length && sampleLanes.length!==expected;
    $("sample-lane-summary").textContent=sampleLanes.length ? tr`${sampleLanes.length} 个样品 · ${unassigned} 个未分组`
        +(mismatch ? tr` · 项目分布为 ${expected} 个泳道，请核对本图分组。` : "") : t("识别或绘制泳道后显示样品。");
    if (!sampleLanes.length) {
        $("roi-tree").innerHTML=t("<p>使用 AI 识别，或手动画出泳道和条带。</p>");
        return;
    }
    const labels=roiLabels(d);
    $("roi-tree").innerHTML=sampleLanes.map((lane,i)=>{
        const group=laneGroup(d,lane);
        const options=groups.map(name=>`<option value="${esc(name)}" ${name===group?"selected":""}>${esc(name)}</option>`).join("");
        const bands=d.bands.filter(b=>b.parent_lane_id===lane.lane_id);
        const sample=laneSample(d,lane) || t("样品 ")+(i+1);
        return tr`<div class="sample-lane">${treeItem(lane,labels)}
            <div class="sample-lane-fields"><label class="field">${esc(sample)}
            <select data-lane-group="${esc(lane.lane_id)}" aria-label="${labels.get(key(lane))} 分组"><option value="">未分组</option>${options}</select></label></div>
            ${bands.map(b=>treeItem(b,labels)).join("")}</div>`;
    }).join("");
}

function renderSelection() {
    const records=selection(), r=records[0], d=doc();
    for (const [button,disabled] of Object.entries({copy:records.length!==1 || !r?.band_id,split:records.length!==1 || !r?.band_id || r.locked,
        merge:records.length<2 || records.some(b=>!b.band_id||b.locked||b.parent_lane_id!==r.parent_lane_id),
        remove:!records.some(b=>!b.locked)})) $(button).disabled=disabled;
    if (!r || !d) {
        $("selection").innerHTML=t('<p class="subtle">选中矩形查看坐标和定量。</p>');
        return;
    }
    if (records.length>1) {
        const edit=records.every(record=>record.band_id)
            ? t('<label class="field">为选中条带设置蛋白名<input data-bulk-protein list="protein-options" placeholder="按 Enter 或离开输入框应用"></label>') : "";
        $("selection").innerHTML=tr`<p class="subtle">已选中 ${records.length} 个 ROI。拖动任一选中框的边缘控制点可同步调整。</p>`+edit;
        return;
    }
    const isBand=!!r.band_id;
    const labels=roiLabels(d), parent=isBand ? laneFor(r) : null;
    const value= d.confirmed && results.rows.find(row=>row.image_id===d.id && row.band_id===r.band_id);
    const input=(label,name,placeholder="")=>`<label class="field">${label}<input data-roi-field="${name}" value="${esc(name==="roi_name" ? roiName(r) : r[name])}" placeholder="${esc(placeholder)}"></label>`;
    const options=(items,picked)=>items.map(([id,name])=>`<option value="${esc(id)}" ${id===picked?"selected":""}>${esc(name)}</option>`).join("");
    const choose=(label,name,items)=>`<label class="field">${label}<select data-roi-field="${name}">${options(items,r[name])}</select></label>`;
    let content=input(isBand ? t("条带备注名") : t("泳道备注名"),"roi_name");
    if (isBand) {
        content+=choose(t("父泳道"),"parent_lane_id",d.lanes.map(l=>[l.lane_id,displayLabel(l,labels)]));
        content+=input(t("蛋白名称"),"protein_name")+input(t("生物学重复 ID"),"sample_name",parent.sample_name || t("沿用泳道设置"))
            +input(t("组别"),"group_name",parent.group_name || t("沿用泳道设置"));
        content+=choose(t("指定内参"),"reference_band_id",[["",t("按蛋白自动配对")],...d.bands
            .filter(b=>b!==r && b.parent_lane_id===r.parent_lane_id).map(b=>[b.band_id,displayLabel(b,labels)+(b.protein_name ? " · "+b.protein_name : "")])]);
        if (r.mask_id) content+=choose(t("测量区域"),"quantification_method",[["rectangle",t("矩形")],["mask",t("AI Mask（可调范围）")]]);
    } else content+=input(t("生物学重复 ID"),"sample_name")+input(t("组别"),"group_name");
    const locked=r.locked ? "checked" : "", visible=r.visible ? "checked" : "";
    const details=value ? tr`<p class="stats-mini">原始积分 ${num(value.integrated_density)} · CTCF ${num(value.ctcf)}<br>背景 ${num(value.background_mean)} · 饱和 ${num(value.saturation_percentage)}% (${value.saturated_pixel_count} px)</p>`: "";
    $("selection").innerHTML=tr`<div class="selected-info"><p>${esc(displayLabel(r,labels))} · ${esc(r.source)} · (${r.x}, ${r.y}) · ${r.width} × ${r.height} px · ${r.width*r.height} px²</p>
        <div class="fields">${content}</div><div class="display-options"><label><input data-roi-field="locked" type="checkbox" ${locked}>锁定</label>
        <label><input data-roi-field="visible" type="checkbox" ${visible}>显示</label></div>${details}</div>`;
}

function focus(r) {
    selected=[key(r)];
    singleCanvasROI=key(r);
    pan={x:stage.clientWidth/2-(r.x+r.width/2)*zoom,y:stage.clientHeight/2-(r.y+r.height/2)*zoom};
    position();
    draw();
}

function pointer(event) {
    const bounds=svg.getBoundingClientRect();
    return {sx:event.clientX-bounds.left,sy:event.clientY-bounds.top,
        x:(event.clientX-bounds.left-pan.x)/zoom,y:(event.clientY-bounds.top-pan.y)/zoom};
}

function mayMove(r) {
    return !r.locked && (!r.lane_id || !doc().bands.some(b=>b.parent_lane_id===r.lane_id && b.locked));
}

function down(event) {
    if (!doc() || event.button!==0 && event.button!==1) return;
    const pt=pointer(event);
    if (space || event.button===1) {
        event.preventDefault();
        gesture={kind:"pan",pt,pan:{...pan}};
        stage.classList.add("dragging");
    } else if (mode!=="select") {
        if (pt.x<0 || pt.y<0 || pt.x>doc().meta.width || pt.y>doc().meta.height) return;
        gesture={kind:"draw",pt};
    } else {
        const target=event.target.closest("[data-roi]");
        const id=target?.dataset.roi;
        const additive=event.shiftKey || event.ctrlKey || event.metaKey;
        if (!target || event.shiftKey) {
            gesture={kind:"marquee",pt,additive,id};
        } else if (additive) {
            toggleROI(id);
            return;
        } else if (!startEdit(pt,id,target.dataset.edge || "move")) {
            return;
        }
    }
    svg.setPointerCapture(event.pointerId);
}

function toggleROI(id) {
    selected=selected.includes(id) ? selected.filter(k=>k!==id) : [...selected,id];
    draw();
}

function pairedSelection(record, pt) {
    const lane=record.lane_id ? record : laneFor(record);
    const band=record.band_id ? record : doc().bands.filter(b=>b.parent_lane_id===lane.lane_id && roiVisible(b))
        .sort((a,b)=>Math.abs(a.y+a.height/2-pt.y)-Math.abs(b.y+b.height/2-pt.y))[0];
    return lane && band && roiVisible(lane) ? [key(lane),key(band)] : [key(record)];
}

function movingIDs(records) {
    const movable=records.filter(mayMove);
    const lanes=new Set(movable.filter(item=>item.lane_id).map(item=>item.lane_id));
    return {lanes,ids:movable.filter(item=>!lanes.has(item.parent_lane_id)).map(key)};
}

function startEdit(pt,id,edge) {
    const r=rois().find(roi=>key(roi)===id);
    const pair=pairedSelection(r,pt);
    const picked=selection();
    const singleOnClick=edge==="move" && picked.length===2 && selected.includes(id)
        && picked.some(lane=>lane.lane_id && picked.some(band=>band.parent_lane_id===lane.lane_id)) ? id : null;
    if (!selected.includes(id) || (edge==="move" && selected.length===1 && singleCanvasROI!==id)) {
        selected=edge==="move" ? pair : [id];
        singleCanvasROI=null;
    }
    draw();
    if (!mayMove(r)) {
        if (singleOnClick) {
            selected=[singleOnClick];
            singleCanvasROI=singleOnClick;
            draw();
        }
        notify(t("泳道或其子条带已锁定。"),true);
        return false;
    }
    const {lanes:movingLanes,ids}=movingIDs(selection());
    const bands=doc().bands.filter(b=>ids.includes(key(b)) || movingLanes.has(b.parent_lane_id));
    const before=snapshot(doc());
    const original=new Map([...before.lanes,...before.bands].map(r=>[key(r),r]));
    gesture={kind:"edit",pt,edge,ids,before,original,singleOnClick,bands:new Set(bands.map(b=>b.band_id))};
    return true;
}

function move(event) {
    if (!gesture || !doc()) return;
    const pt=pointer(event), dx=pt.x-gesture.pt.x, dy=pt.y-gesture.pt.y;
    if (gesture.kind==="pan") {
        pan={x:gesture.pan.x+pt.sx-gesture.pt.sx,y:gesture.pan.y+pt.sy-gesture.pt.sy};
        position();
        return;
    }
    const image=imageRect();
    if (gesture.kind==="draw" || gesture.kind==="marquee") {
        const clamp=(value,length)=>Math.round(Math.max(0,Math.min(length,value)));
        const x=clamp(pt.x,image.width), y=clamp(pt.y,image.height);
        const first={x:clamp(gesture.pt.x,image.width),y:clamp(gesture.pt.y,image.height)};
        const isClick=gesture.kind==="marquee" && Math.hypot(dx,dy)*zoom<4;
        gesture.draft=isClick ? null : {
            x:Math.min(first.x,x),y:Math.min(first.y,y),width:Math.abs(first.x-x),height:Math.abs(first.y-y),
        };
    } else {
        applyROIMovement(gesture,dx,dy);
        if (gesture.bands.size) queueLiveQuantification(gesture);
    }
    overlays();
}

function applyROIMovement({original,ids,edge},dx,dy) {
    const d=doc(), image=imageRect();
    const byID=new Map(rois().map(r=>[key(r),r]));
    const shapes=ids.map(id=>byID.get(id)).map(r=>{
        const old=original.get(key(r)), parent=r.band_id ? laneFor(r) : null;
        const free=parent && !parent.locked && (parent.follows_band || !roiVisible(parent));
        return {r,old,parent,free,boundary:parent && d.constrain && !free ? original.get(key(parent)) : image};
    });
    if (shapes.length>1) {
        const moved=(old,next,axis,size,leading,trailing)=>edge==="move" || edge.includes(leading)
            ? next[axis]-old[axis] : edge.includes(trailing) ? next[axis]+next[size]-old[axis]-old[size] : 0;
        for (const {old,boundary} of shapes) {
            const next=dragBox(old,dx,dy,edge,boundary);
            dx=moved(old,next,"x","width","w","e");
            dy=moved(old,next,"y","height","n","s");
        }
    }
    const expanded=new Set();
    const moveBand=(band,geometry,old)=>{
        Object.assign(band,geometry);
        if (old.geometry_edited || Object.keys(geometry).some(key=>geometry[key]!==old[key])) band.geometry_edited=true;
        else delete band.geometry_edited;
    };
    for (const {r,old,parent,free,boundary} of shapes) {
        const geometry=dragBox(old,dx,dy,edge,boundary);
        if (r.lane_id) {
            Object.assign(r,geometry);
            for (const band of d.bands.filter(b=>b.parent_lane_id===r.lane_id)) {
                const previous=original.get(key(band));
                moveBand(band,transformChild(previous,old,r,d.constrain,image),previous);
            }
        } else {
            moveBand(r,geometry,old);
            if (free) expanded.add(parent);
        }
    }
    for (const lane of expanded) {
        const bands=d.bands.filter(b=>b.parent_lane_id===lane.lane_id);
        if (lane.follows_band) Object.assign(lane,box(bands[0]));
        else if (d.constrain) Object.assign(lane,union([original.get(key(lane)),...bands]));
    }
}

async function up(event) {
    const action=gesture;
    if (!action) return;
    gesture=null;
    clearTimeout(liveTimer);
    liveTimer=null;
    $("live-quantification").hidden=true;
    stage.classList.remove("dragging");
    if (event?.type==="pointercancel") {
        if (action.before) Object.assign(doc(),action.before);
        draw();
    } else if (action.kind==="marquee") {
        if (action.draft?.width && action.draft.height) {
            const hits=rois().filter(r=>roiVisible(r) && overlap(r,action.draft)).map(key);
            selected=action.additive ? [...new Set([...selected,...hits])] : hits;
        } else if (action.id) {
            toggleROI(action.id);
            return;
        } else if (!action.additive) {
            selected=[];
        }
        draw();
        return;
    } else if (action.kind==="edit") {
        if (action.singleOnClick && JSON.stringify(snapshot(doc()))===JSON.stringify(action.before)) {
            selected=[action.singleOnClick];
            singleCanvasROI=action.singleOnClick;
            draw();
        } else commit(action.edge==="move" ? "移动 ROI" : "调整 ROI 大小",action.before);
    } else if (action.kind==="draw" && action.draft?.width>1 && action.draft.height>1) {
        if (mode==="region") {
            setRegion(action.draft);
            setMode("select");
            await detect().catch(fail);
        } else {
            try {
                await addROI(action.draft);
            } catch (error) {
                fail(error);
            }
        }
    }
    overlays();
}

function chooseDialog(title,message,options=[]) {
    return new Promise(resolve=>{
        const dialog=$("choice-dialog");
        $("choice-title").textContent=title;
        $("choice-text").textContent=message;
        $("choice-options").replaceChildren();
        if (options.length) {
            const select=document.createElement("select");
            for (const [value,label] of options) select.add(new Option(label,value));
            select.setAttribute("aria-label",t("选择操作"));
            $("choice-options").append(select);
        }
        dialog.returnValue="";
        dialog.addEventListener("close",()=>resolve(dialog.returnValue==="ok" ? ($("choice-options").firstChild?.value || "ok") : null),{once:true});
        dialog.showModal();
    });
}

const manualType = () => $("manual-draw-type").value;

function drawnROIs(rect) {
    const type=manualType();
    if (type==="band") {
        const d=doc();
        const hits=d.lanes.flatMap(lane=>{
            const band=intersection(rect,lane);
            return band ? [{band,parent:lane.lane_id}] : [];
        });
        const centerXOfDraw=centerX(rect);
        if (hits.some(({band})=>band.x<=centerXOfDraw && centerXOfDraw<band.x+band.width)) return hits;
        const row=manualBandRow(d,rect);
        const inRowRegion=row.inAI || row.containingRow;
        const size=automaticRowSize(row.related);
        // A missed lane has no parent ROI to intersect. Use the drawn box as its seed.
        if (inRowRegion && (!hits.length || size && rect.width<=size.width)) {
            return [{lane:box(rect),band:box(rect)}];
        }
        return hits;
    }
    const count=$("manual-lane-count");
    if (!count.validity.valid) return [];
    return splitLanes(rect,count.valueAsNumber,2)
        .map(lane=>type==="nested" ? {lane,band:box(lane)} : {lane});
}

function manualBandRow(d, band) {
    if (!band) return {related:[]};
    const inAI=!d.detection_lane && inRegion(band,d.detection_region);
    const aligned=d.bands.filter(b=>sameBandRow(bandEvidence(b),band));
    const distance=b=>Math.abs(centerY(bandEvidence(b))-centerY(band));
    const nearest=aligned.filter(b=>b.manual_row_id).sort((a,b)=>distance(a)-distance(b))[0];
    const containingRow=Object.entries(d.row_regions ?? {}).find(([id,region])=>
        inRegion(band,region) && d.bands.some(b=>b.manual_row_id===id));
    const id=nearest?.manual_row_id || (inAI && d.detection_row_id) || containingRow?.[0];
    return {id,inAI,containingRow,related:id ? d.bands.filter(b=>b.manual_row_id===id) : aligned};
}

function automaticRowSize(bands) {
    const automatic=bands.filter(b=>b.source!=="Manual" && !b.geometry_edited);
    const standardized=automatic.filter(b=>b.standard_size);
    const sizes=new Map();
    for (const {width,height} of standardized.length ? standardized : automatic) {
        const key=`${width}x${height}`;
        const size=sizes.get(key) || {width,height,count:0};
        size.count++;
        sizes.set(key,size);
    }
    const [common,other]=[...sizes.values()].sort((a,b)=>b.count-a.count);
    if (common && common.count>(other?.count ?? 0) && (standardized.length || common.count>1)) return common;
}

function manualROIs(rect) {
    const d=doc(), areas=drawnROIs(rect);
    const first=areas.find(area=>area.band)?.band;
    const row=manualBandRow(d,first);
    const size=automaticRowSize(row.related);
    if (!size) return {areas,row};
    const adjusted=areas.map(area=>{
        const {band,parent,lane}=area;
        if (!band) return area;
        const boundary=parent ? d.lanes.find(l=>l.lane_id===parent) : imageRect();
        if (size.width>boundary.width || size.height>boundary.height) return area;
        const fitted=centeredBox(band,size.width,size.height,boundary);
        const requiresReview=d.bands.some(b=>overlap(fitted,bandEvidence(b)));
        if (requiresReview && areas.length>1) return area;
        if (requiresReview) fitted.rectangle_review=true;
        return {...area,band:fitted,lane:lane ? box(fitted) : undefined,snapped:true,seed:band};
    });
    const overlapping=adjusted.some((area,i)=>area.snapped && adjusted.some((other,j)=>i!==j && other.band && overlap(area.band,other.band)));
    return {areas:overlapping ? areas : adjusted,row};
}

async function centerSupplementedBands(d,areas,before) {
    const seeds=areas.filter(area=>area.band);
    const centers=await findBandCenters(d,seeds.map(area=>area.seed || area.band),before,true);
    if (!centers) return null;
    const refined=seeds.map((area,index)=>{
        const center=centers[index];
        if (!center) return area;
        const {parent,lane,band}=area;
        const boundary=parent ? d.lanes.find(l=>l.lane_id===parent) : imageRect();
        const fitted=centeredBandBox(band,center,band.width,band.height,boundary);
        if (seeds.length>1 && d.bands.some(b=>overlap(fitted,bandEvidence(b)))) return area;
        return {...area,band:{...band,...fitted,signal_center:center,
            rectangle_review:band.rectangle_review || d.bands.some(b=>overlap(fitted,bandEvidence(b)))},
            lane:lane ? box(fitted) : undefined};
    });
    return areas.map(area=>{
        const next=refined[seeds.indexOf(area)];
        if (!next || refined.some(peer=>peer!==next && overlap(next.band,peer.band)) ||
            seeds.some(peer=>peer!==area && overlap(next.band,peer.band))) return area;
        return next;
    });
}

async function addROI(rect) {
    const d=doc(), before=snapshot(d), type=manualType();
    let {areas,row}=manualROIs(rect);
    if (!areas.length) {
        if (type==="band") throw new Error(t("条带框未覆盖泳道，请先画泳道，再拖框覆盖需要的泳道。"));
        if (!$("manual-lane-count").checkValidity()) {
            $("manual-lane-count").focus();
            throw new Error(t("泳道数量请输入 1–100 的整数。"));
        }
        throw new Error(t("大框太小，无法为指定数量的泳道留出间距。请扩大框选范围或减少泳道数。"));
    }
    const {id:existingRow,inAI,containingRow,related}=row;
    let centerUnavailable=false;
    if (related.some(b=>b.source!=="Manual") && areas.some(area=>area.band)) {
        const centered=await centerSupplementedBands(d,areas,before);
        centerUnavailable=!centered;
        areas=centered ?? areas;
    }
    const rowId=areas.some(area=>area.band) ? existingRow || crypto.randomUUID() : null;
    const {name:protein,inherited}=nameForNewBand(d,related,!inAI && !containingRow);
    if (rowId) d.manual_row_id=rowId;
    if (inAI && rowId) {
        d.detection_row_id=rowId;
        rememberRowRegion(d,rowId,d.detection_region);
    }
    for (const band of related) band.manual_row_id ||= rowId;
    const existing=[...d.lanes];
    const added=areas.map(({lane,band,parent,snapped})=>{
        let roi;
        if (lane) {
            const alignedLanes=band ? existing.filter(l=>{
                const common=Math.min(l.x+l.width,band.x+band.width)-Math.max(l.x,band.x);
                const center=band.x+band.width/2;
                const aligned=snapped ? center>=l.x && center<=l.x+l.width && common>=.65*Math.min(l.width,band.width)
                    : common>=.7*Math.max(l.width,band.width);
                return aligned && !l.locked
                    && d.bands.filter(b=>b.parent_lane_id===l.lane_id).every(b=>!sameBandRow(b,band));
            }) : [];
            if (alignedLanes.length===1) {
                roi=alignedLanes[0];
                Object.assign(roi,union([roi,band]));
            } else {
                roi=makeLane(lane,nextId("Lane"));
                if (band) roi.follows_band=true;
                d.lanes.push(roi);
            }
        }
        if (band) {
            roi=makeBand(band,nextId("Band"),parent || roi.lane_id);
            roi.manual_row_id=rowId;
            roi.protein_name=protein;
            roi.protein_inherited=inherited;
            d.bands.push(roi);
        }
        return key(roi);
    });
    selected=added;
    singleCanvasROI=null;
    if (rowId) d.pending_row_protein="";
    const unit=type==="lane" ? "个泳道" : "个条带";
    commit(`新建 ${areas.length} ${unit}`,before);
    if (centerUnavailable) notify(t("已按拖选位置保存条带框，灰度自动居中暂不可用。"));
}


function updateROI(field,value) {
    const d=doc(), r=selection()[0], before=snapshot(d);
    const name=value?.trim ? value.trim() : value;
    if (field==="parent_lane_id" && name!==r.parent_lane_id) {
        if (r.locked) throw new Error(t("请先解锁条带。"));
        const parent=d.lanes.find(l=>l.lane_id===name);
        if (d.constrain && !within(r,parent)) throw new Error(t("请先关闭边界限制并移动条带，或调整目标泳道使其包含条带。"));
        r.reference_band_id="";
        for (const b of d.bands.filter(b=>b.reference_band_id===r.band_id)) b.reference_band_id="";
    }
    if (field==="group_name" && r.lane_id) assignLaneGroup(d,r,name);
    else r[field]=name;
    if (field==="protein_name") r.protein_inherited=false;
    selected=[key(r)];
    if (field==="group_name" && r.lane_id) return commitLaneDistribution("设置泳道分组",before);
    commit("修改 "+field,before,["visible","locked","protein_name","sample_name","group_name","reference_band_id","roi_name"].includes(field));
}

function clearReferences(d) {
    for (const b of d.bands) if (b.reference_band_id && !d.bands.some(r=>r.band_id===b.reference_band_id && r.parent_lane_id===b.parent_lane_id)) b.reference_band_id="";
}

async function remove() {
    const d=doc(), chosen=selection().filter(r=>!r.locked);
    const laneIds=new Set(chosen.filter(r=>r.lane_id).map(r=>r.lane_id));
    const bandIds=new Set(chosen.filter(r=>r.band_id).map(r=>r.band_id));
    const children=d.bands.filter(b=>laneIds.has(b.parent_lane_id));
    const left=d.lanes.filter(l=>!laneIds.has(l.lane_id));
    let destination;
    if (children.length) {
        const locked=children.some(b=>b.locked);
        const choices=left.filter(l=>!d.constrain || children.every(b=>within(b,l))).map(l=>["move:"+l.lane_id,t("保留并转移到 ")+l.lane_id]);
        if (!locked) choices.push(["delete",t("同时删除子条带")]);
        if (!choices.length) throw new Error(t("请先解锁子条带，或准备可容纳全部子条带的目标泳道。"));
        destination=await chooseDialog(t("删除泳道"),tr`选中的泳道包含 ${children.length} 个条带，请确认如何处理。`,choices);
        if (!destination) return;
    }
    const before=snapshot(d);
    if (destination==="delete") children.forEach(b=>bandIds.add(b.band_id));
    if (destination?.startsWith("move:")) children.forEach(b=>{
        b.parent_lane_id=destination.slice(5);
        bandIds.delete(b.band_id);
    });
    d.bands=d.bands.filter(b=>!bandIds.has(b.band_id));
    d.lanes=left.filter(l=>!l.follows_band || l.locked || d.bands.some(b=>b.parent_lane_id===l.lane_id));
    clearReferences(d);
    selected=[];
    commit("删除 ROI",before);
}

async function clear() {
    if (!doc() || !rois().length) return;
    if (rois().some(r=>r.locked)) throw new Error(t("请先解锁所有 ROI。"));
    if (!await chooseDialog(t("清空当前图像"),t("确认删除当前图像中的所有泳道及条带？"))) return;
    const before=snapshot(doc());
    doc().lanes=[];
    doc().bands=[];
    doc().manual_row_id=null;
    doc().detection_row_id=null;
    doc().row_regions={};
    selected=[];
    commit("清空 ROI",before);
}

function manualBandFrom(r,coords) {
    const band={...r,...coords,band_id:nextId("Band"),source:"Manual",locked:false,quantification_method:"rectangle"};
    delete band.mask_id;
    delete band.mask_label;
    return band;
}

function copy() {
    const r=selection()[0], d=doc(), before=snapshot(d);
    const lane=laneFor(r), single=lane.follows_band && !lane.locked;
    const boundary=d.constrain && !single ? lane : imageRect();
    const b=manualBandFrom(r,fitBox({...r,x:r.x+5,y:r.y+5},boundary));
    if (JSON.stringify(box(r))===JSON.stringify(box(b))) {
        Object.assign(b,fitBox({...r,x:r.x-5,y:r.y-5},boundary));
    }
    if (single) Object.assign(lane,union([lane,b]));
    b.reference_band_id="";
    d.bands.push(b);
    selected=[key(b)];
    commit("复制条带",before);
}

async function split() {
    const r=selection()[0], d=doc();
    const options=[];
    if (r.height>1) options.push(["height",t("分成上下两框")]);
    if (r.width>1) options.push(["width",t("分成左右两框")]);
    if (!options.length) throw new Error(t("该条带尺寸太小。"));
    const axis=await chooseDialog(t("拆分条带"),t("在选定方向的中点拆分。"),options);
    if (!axis) return;
    const before=snapshot(d), position=axis==="height" ? "y" : "x", first=Math.floor(r[axis]/2);
    const b1=manualBandFrom(r,{[axis]:first});
    Object.assign(r,b1,{band_id:r.band_id});
    delete r.mask_id;
    delete r.mask_label;
    const b2=manualBandFrom(r,{[axis]:before.bands.find(b=>b.band_id===r.band_id)[axis]-first,[position]:r[position]+first});
    b2.reference_band_id="";
    d.bands.push(b2);
    selected=[key(r),key(b2)];
    commit("拆分条带",before);
}

async function merge() {
    const records=selection(), d=doc(), first=records[0];
    if (!await chooseDialog(t("合并条带"),t("使用覆盖所有选中条带的矩形，继承第一个条带的注释。"))) return;
    const before=snapshot(d);
    const combined=manualBandFrom(first,union(records));
    combined.band_id=first.band_id;
    d.bands=d.bands.filter(b=>!records.includes(b));
    d.bands.push(combined);
    clearReferences(d);
    selected=[key(combined)];
    commit("合并条带",before);
}

function setRegion(region, lane=null) {
    const d=doc();
    if (!d || busyAI) return;
    d.detection_region=region ? box(region) : null;
    delete d.scan_region;
    d.manual_row_id=null;
    d.detection_row_id=null;
    d.detection_lane=lane;
    dirty=true;
    draw();
}

function acceptDetections(d, found, region, replace, laneId, rowId, refreshAutomatic) {
    const originalLanes=[...d.lanes], originalBands=[...d.bands], updated=new Set();
    const laneCenters=new Map(originalLanes.map(l=>{
        const centers=originalBands.filter(b=>b.parent_lane_id===l.lane_id).map(b=>centerX(bandEvidence(b))).sort((a,b)=>a-b);
        return [l,centers[Math.floor(centers.length/2)] ?? centerX(l)];
    }));
    let added=0, replaced=0, skipped=0;
    for (const group of found.lanes) {
        let newLane;
        for (const b of group.bands) {
            const core=bandEvidence(b);
            const hits=originalBands.filter(existing=>overlap(core,bandEvidence(existing)));
            if (b.detected_rect && hits.length>1) {
                const distance=existing=>{
                    const evidence=bandEvidence(existing);
                    return Math.hypot(centerX(core)-centerX(evidence),centerY(core)-centerY(evidence));
                };
                hits.sort((a,b)=>distance(a)-distance(b));
                if (distance(hits[0])<distance(hits[1])) hits.length=1;
            }
            const lanes=originalLanes.filter(l=>within(core,l));
            const explicit=lanes.find(l=>l.lane_id===laneId);
            let parent=explicit || (lanes.length===1 ? lanes[0] : null);
            if (hits.length) {
                const prior=hits[0];
                const tighter=prior.source!=="Manual" && b.width===prior.width && b.height<prior.height && within(b,prior);
                const standardized=b.standard_size && prior.source!=="Manual";
                const autoRefresh=refreshAutomatic && standardized && !prior.geometry_edited;
                if ((!replace && !autoRefresh) || hits.length!==1 || prior.locked ||
                    !(autoRefresh ? inRegion(bandEvidence(prior),region) : within(prior,region)) || updated.has(prior) ||
                    (rowId && prior.manual_row_id && prior.manual_row_id!==rowId) ||
                    found.method!=="gelgenie" && b.width<=prior.width && !tighter && !standardized) {
                    skipped++;
                    continue;
                }
                const priorLane=laneFor(prior);
                if (b.detected_rect && (within(b,priorLane) || !priorLane.locked)) {
                    Object.assign(priorLane,union([priorLane,b]));
                    parent=priorLane;
                } else if ((found.method!=="gelgenie" || standardized) && !parent && !priorLane.locked && !lanes.length &&
                    originalLanes.every(l=>l===priorLane || !overlap(union([priorLane,b]),l))) {
                    Object.assign(priorLane,union([priorLane,b]));
                    parent=priorLane;
                }
                if (parent!==priorLane || !within(b,priorLane)) {
                    skipped++;
                    continue;
                }
                Object.assign(prior,box(b),{source:b.source});
                delete prior.geometry_edited;
                if (b.standard_size) prior.standard_size=true;
                else delete prior.standard_size;
                if (b.detected_rect) prior.detected_rect=box(b.detected_rect);
                else delete prior.detected_rect;
                if (b.signal_center) prior.signal_center=b.signal_center;
                else delete prior.signal_center;
                if (b.rectangle_review) prior.rectangle_review=true;
                else delete prior.rectangle_review;
                if (b.mask_id) {
                    Object.assign(prior,{mask_id:b.mask_id,mask_label:b.mask_label});
                }
                if (b.supporting_pixels) {
                    if (!tighter) prior.quantification_method="rectangle";
                    prior.supporting_pixels=b.supporting_pixels;
                } else delete prior.supporting_pixels;
                updated.add(prior);
                replaced++;
                continue;
            }
            if (!parent && (found.method!=="gelgenie" || rowId) && (!lanes.length || b.detected_rect)) {
                const center=centerX(core);
                const aligned=originalLanes.filter(l=>{
                    const horizontal=Math.min(core.x+core.width,l.x+l.width)-Math.max(core.x,l.x);
                    return center>=l.x && center<=l.x+l.width && horizontal>=0.65*Math.min(core.width,l.width);
                });
                if (b.detected_rect && aligned.length>1) {
                    const distance=l=>Math.abs(center-laneCenters.get(l));
                    aligned.sort((a,b)=>distance(a)-distance(b));
                    if (distance(aligned[0])<distance(aligned[1])) aligned.length=1;
                }
                if (aligned.length) {
                    const l=aligned[0], expanded=union([l,b]);
                    if (aligned.length!==1 || l.locked || !b.detected_rect && originalLanes.some(other=>other!==l && overlap(expanded,other))) {
                        skipped++;
                        continue;
                    }
                    Object.assign(l,expanded);
                    parent=l;
                }
            }
            if (parent && !within(b,parent)) {
                if (parent.locked) {
                    skipped++;
                    continue;
                }
                Object.assign(parent,union([parent,b]));
            }
            if (!parent && originalLanes.some(l=>overlap(core,l))) {
                skipped++;
                continue;
            }
            if (!parent) {
                if (!newLane) {
                    newLane=makeLane(group,nextId("Lane"),b.source);
                    d.lanes.push(newLane);
                }
                parent=newLane;
            }
            d.bands.push(makeBand(b,nextId("Band"),parent.lane_id,b.source));
            added++;
        }
    }
    return {added,replaced,skipped,updated};
}

async function detect(refreshAutomatic=false) {
    const d=doc();
    if (!d?.detection_region || busyAI) return;
    const region=clone(d.detection_region), laneId=d.detection_lane, replace=!!d.replace_region;
    const before=snapshot(d), minimum=d.detection_minimum ?? DEFAULT_MINIMUM, settings=clone(d.settings);
    const method=$("detect-method").value;
    const sameRow=!laneId;

    busyAI=true;
    draw();
    notify(method==="gelgenie" ? t("GelGenie 正在运行，请稍候。") : t("正在识别单排条带…"));
    try {
        const found=await api("/api/detect",{id:d.id,minimum,region,settings,method});
        if (doc()!==d || JSON.stringify(snapshot(d))!==JSON.stringify(before) || JSON.stringify(settings)!==JSON.stringify(d.settings)) {
            throw new Error(t("推理期间图像、参数或 ROI 已更改，请重新识别。"));
        }
        const scanRegion=found.scan_region || region;
        const withinScan=sameRow ? rowBands(d,scanRegion) : [];
        const aligned=withinScan.filter(band=>found.bands.some(candidate=>sameBandRow(bandEvidence(band),bandEvidence(candidate))));
        const rowId=sameRow ? d.detection_row_id || chooseRowFromBands(aligned) || crypto.randomUUID() : null;
        const prior=sameRow ? d.bands.filter(b=>b.manual_row_id===rowId || !b.manual_row_id && aligned.includes(b)) : [];
        const singleRow=sameRow && (method!=="gelgenie" || found.row_count===1);
        const centers=new Map();
        if (singleRow && prior.length) {
            const resolved=await findBandCenters(d,prior.map(bandEvidence),before);
            prior.forEach((band,i)=>centers.set(band,resolved[i]));
        }
        const {name,inherited}=nameForNewBand(d,prior);
        const beforeBands=new Set(d.bands);
        if (JSON.stringify(d.scan_region) !== JSON.stringify(scanRegion)) {
            d.scan_region=scanRegion;
            dirty=true;
        }
        const {added,replaced,skipped,updated}=acceptDetections(d,found,region,replace,laneId,rowId,refreshAutomatic);
        for (const band of updated) centers.delete(band);
        let named=false;
        const detected=d.bands.filter(b=>!beforeBands.has(b));
        const bands=sameRow ? [...prior,...detected] : detected;
        if (bands.length) {
            const newBands=new Set(detected);
            for (const band of bands) {
                if (rowId && !band.manual_row_id) {
                    band.manual_row_id=rowId;
                    named=true;
                }
                if (newBands.has(band) || !band.protein_name && band.protein_inherited!==false) {
                    band.protein_name=name;
                    band.protein_inherited=inherited;
                    named ||= !!name;
                }
            }
            if (rowId) {
                d.manual_row_id=d.detection_row_id=rowId;
                rememberRowRegion(d,rowId,region);
            }
            d.pending_row_protein="";
        }
        const {changed:equalized,blocked}=singleRow ? equalizeBandSizes(d,bands,middleRectangle(bands),region,centers)
            : {changed:0,blocked:0};
        if (added || replaced || equalized) {
            if (found.mask_id) d.mask_ids.push(found.mask_id);
            d.ai.push({...found,parent_lane_id:laneId || null});
            selected=[];
            d.confirmed=true;
            d.confirmation_source={profile:"Profile",hybrid:"Hybrid",gelgenie:"AI"}[method];
            const action={profile:"单排条带补检",hybrid:"单排自动识别",gelgenie:"GelGenie 区域识别"}[method];
            commit(action+"并自动定量",before,true);
            document.querySelector('[data-tab="table"]').click();
        } else if (named) commit("设置本排蛋白名",before,true);
        const note=[equalized ? tr`统一 ${equalized} 个框` : "",blocked ? tr`有 ${blocked} 个框因锁定未统一` : "",
            ...(found.notes?.map(localize) || [])].filter(Boolean).join(" · ");
        notify(tr`候选 ${found.bands.length} 个 · 新增 ${added} · 更新 ${replaced} · 跳过 ${skipped}（重叠或泳道归属不明确）${note ? " · "+note : ""}`);
    } finally {
        busyAI=false;
        draw();
    }
}

function syncFields() {
    const d=doc();
    $("minimum").value=$("minimum-slider").value=d?.detection_minimum ?? (d ? DEFAULT_MINIMUM : minimumPreference);
    $("channel").replaceChildren(...(d?.meta.channels || []).map(ch=>new Option(ch,ch)));
    for (const field of $$("[data-setting]")) {
        field.disabled=!d;
        if (d) field.value=d.settings[field.dataset.setting] ?? "";
    }
    for (const el of $$("[data-norm]")) {
        const value=project.normalization[el.dataset.norm];
        if (el.type==="checkbox") el.checked=el.dataset.norm==="cross_image_position" ? value!==false : !!value;
        else el.value=value ?? plotDefaults[el.dataset.norm] ?? (el.dataset.norm==="test" ? defaultPlotTest : el.dataset.norm==="plot_mode" ? "auto" : "");
    }
    if (!d) return;
    $("preview-mode").value=d.display.view;
    $("display-low").value=d.display.low;
    $("display-high").value=d.display.high;
    $("display-invert").checked=d.display.invert;
    $("display-rgb").checked=d.display.rgb;
    $("display-rgb").disabled=!d.meta.channels.includes("R");
}

function measurementImage({id,name,settings,lanes,bands,constrain,confirmed}) {
    return {id,name,settings,lanes,bands,constrain,confirmed};
}

function measurementProject() {
    return {images:project.images.map(measurementImage),groups:project.groups,normalization:project.normalization};
}

function queueLiveQuantification(action) {
    action.needsPreview=true;
    if (liveTimer || liveRequest) return;
    const panel=$("live-quantification");
    if (panel.hidden) {
        panel.textContent=t("正在更新拖动预览…");
        panel.hidden=false;
    }
    liveTimer=setTimeout(async()=>{
        liveTimer=null;
        if (gesture!==action) return;
        if (measureRequest) {
            queueLiveQuantification(action);
            return;
        }
        action.needsPreview=false;
        const image=doc();
        const request=api("/api/measure/preview",measurementImage(image));
        liveRequest=request;
        try {
            const {rows}=await request;
            if (gesture!==action || doc()!==image) return;
            const affected=rows.filter(row=>action.bands.has(row.band_id));
            const summaries=affected.slice(0,4).map(row=>{
                const position=[row.row_label,row.band_label].filter(Boolean).join(" / ");
                return `${position} · ${num(row.corrected_integrated_density)}（${row.measured_area} px²）`;
            });
            panel.textContent=t("拖动预览 · 所用校正积分  ")+summaries.join("　")
                +(affected.length>4 ? tr`　另有 ${affected.length-4} 个条带` : "");
        } catch (error) {
            if (gesture===action) panel.textContent=error.message;
        } finally {
            if (liveRequest===request) liveRequest=null;
            if (gesture?.kind==="edit" && gesture.needsPreview) queueLiveQuantification(gesture);
        }
    },65);
}

function scheduleMeasure() {
    clearTimeout(calculateTimer);
    const version=++calculateVersion;
    analyzing=project.images.some(d=>d.confirmed);
    measureError=false;
    plotError=false;
    plotPending=false;
    syncResultStatus();
    if (!analyzing) {
        results={rows:[],stats:{samples:[],groups:[],notes:[]},
            pending:project.images.filter(d=>!d.confirmed && d.bands.length).map(d=>d.name)};
        renderResults();
        return;
    }
    if (!results.rows.length) renderResults();
    calculateTimer=setTimeout(async()=>{
        while (measureRequest || liveRequest) {
            await (measureRequest || liveRequest).catch(()=>{});
            if (version!==calculateVersion) return;
        }
        if (version!==calculateVersion) return;
        const request=api("/api/measure",measurementProject());
        measureRequest=request;
        try {
            const response=await request;
            if (version!==calculateVersion) return;
            results=response;
            if (results.errors?.length) notify(results.errors.join(" "),true);
        } catch (error) {
            if (version===calculateVersion) {
                measureError=true;
                fail(error);
            }
        } finally {
            if (measureRequest===request) measureRequest=null;
            if (version===calculateVersion) {
                analyzing=false;
                renderResults(true);
                if (!$("selection").contains(document.activeElement)) renderSelection();
            }
        }
    },40);
}

const columns=[["image","图像"],["lane_label","泳道"],["band_label","条带"],["protein_name","蛋白"],["sample_name","重复 ID"],["group_name","组别"],
    ["area","矩形面积"],["measured_area","计入像素"],["mean_gray_value","原始均值"],["corrected_mean_signal","背景扣除后均值"],["integrated_density","原始积分"],
    ["signal_integrated_density","信号积分"],["background_mean","信号背景均值"],["ctcf","CTCF"],
    ["pixel_corrected_integrated_density","全局像素校正"],["corrected_integrated_density","所用校正积分"],
    ["saturated_pixel_count","饱和像素"],["saturation_percentage","饱和 %"],["quantification_method","计量区域"]];

function syncResultStatus() {
    const tableMessage=analyzing ? t("正在更新定量结果。当前表格可能仍显示上次的结果。")
        : measureError ? t("定量更新失败。请查看状态栏中的错误。") : results.errors?.length ? t("部分图像定量失败，请查看状态栏。")
        : results.rows.length ? t("定量结果已更新") : "";
    const plotMessage=analyzing || plotPending ? t("正在更新表达图和配对结果。")
        : measureError || plotError ? t("表达图更新失败。") : results.rows.length ? t("统计与配对结果已更新") : "";
    for (const [id,message] of [["table-update-status",tableMessage],["plot-update-status",plotMessage]]) {
        const element=$(id), hidden=!message || (id==="table-update-status" && $("table").hidden);
        if (element.textContent!==message) element.textContent=message;
        element.hidden=hidden;
    }
    for (const button of $("plot-body").querySelectorAll("[data-copy-prism]")) {
        button.disabled=analyzing || plotPending || measureError || plotError;
    }
}

function renderResults(force=false) {
    syncResultStatus();
    const rows=results.rows;
    const included=new Map(project.images.filter(d=>d.confirmed).map(d=>[d.id,new Set(d.bands.map(b=>b.band_id))]));
    const visibleRows=rows.filter(r=>included.get(r.image_id)?.has(r.band_id));
    const tableColumns=visibleRows.some(row=>row.row_label) ? [...columns.slice(0,2),["row_label","条带排"],...columns.slice(2)] : columns;
    $("table").innerHTML=visibleRows.length ? `<table><thead><tr>${tableColumns.map(([,name])=>"<th>"+t(name)+"</th>").join("")}</tr></thead><tbody>${
        visibleRows.map(r=>"<tr>"+tableColumns.map(([k])=>"<td>"+(k==="band_label" ?
        `<button class="link" data-focus="${esc(r.band_id)}" data-owner="${r.image_id}">${esc(r.band_label)}</button>` :
        typeof r[k]==="number" ? num(r[k]) : esc(r[k]))+"</td>").join("")+"</tr>").join("")}</tbody></table>`
        : `<p class="placeholder">${analyzing?t("正在定量…"):t("确认当前图像的 ROI 后显示定量结果。")}</p>`;
    const history=doc()?.history || [];
    $("history").innerHTML=history.length ? tr`<table><thead><tr><th>时间</th><th>操作</th><th>ROI</th><th>父泳道</th><th>前 → 后 (x, y, 宽, 高)</th></tr></thead><tbody>${
        [...history].reverse().flatMap(h=>(h.changes.length ? h.changes : [{}]).map(r=>`<tr><td>${esc(new Date(h.time).toLocaleString(locale()))}</td><td>${esc(localize(h.action))}</td><td>${esc(r.roi_id)}</td><td>${esc(r.parent_lane_id)}</td><td>${
        [r.before,r.after].map(rect=>rect ? Object.values(box(rect)).join(", ") : "—").join(" → ")}</td></tr>`)).join("")}</tbody></table>` :
        t('<p class="placeholder">当前图像暂无编辑记录。</p>');
    const proteins=new Map(), groups=new Set();
    for (const b of project.images.flatMap(d=>d.bands)) {
        const name=b.protein_name?.trim();
        if (name) proteins.set(name.toLowerCase(),name);
        if (b.group_name) groups.add(b.group_name);
    }
    for (const l of project.images.flatMap(d=>d.lanes)) if (l.group_name) groups.add(l.group_name);
    const labels=[...new Set([...proteins.values(),"GAPDH","β-actin","Total Protein"])];
    $("protein-options").replaceChildren(...labels.map(name=>new Option(name,name)));
    for (const role of ["target","reference"]) {
        const select=$("plot-"+role+"-protein");
        const chosen=project.normalization[role]?.trim() || "";
        const fromRows=results.stats[role];
        const autoLabel=!chosen && fromRows ? t("自动 · ")+fromRows : t("自动");
        const names=[...proteins.values()].sort((a,b)=>a.localeCompare(b));
        const value=proteins.get(chosen.toLowerCase()) || chosen;
        if (chosen && !proteins.has(chosen.toLowerCase())) names.push(chosen);
        select.replaceChildren(new Option(autoLabel,""),...names.map(name=>new Option(name,name)));
        select.value=value;
    }
    const mode=project.normalization.plot_mode ?? "auto";
    const automatic=mode==="auto";
    const multiple=(automatic ? results.stats.plot_mode : mode)==="multiple";
    const display=t(multiple ? "多个目标蛋白合图" : "单个目标蛋白");
    const dropdown=$("plot-mode");
    dropdown.querySelector('[value="auto"]').textContent=automatic && results.stats.plot_mode ? t("自动 · ")+display : t("自动");
    dropdown.value=mode;
    $("plot-target-protein").closest("label").hidden=multiple;
    $("plot-multiple-targets").hidden=!multiple;
    if (multiple) {
        const names=results.stats.available_targets ?? [];
        const selected=new Set((results.stats.selected_targets ?? []).map(name=>name.toLowerCase()));
        const choices=$("plot-target-checklist");
        const signature=JSON.stringify([locale(),names,[...selected]]);
        if (choices.dataset.signature!==signature) {
            choices.dataset.signature=signature;
            choices.innerHTML=names.map(name=>`<label><input type="checkbox" value="${esc(name)}"
                ${selected.has(name.toLowerCase())?"checked":""}> ${esc(name)}</label>`).join("")
                || t('<span class="subtle">先给目标条带填写蛋白名。</span>');
        }
    }
    $("group-options").replaceChildren(...[...groups].map(name=>new Option(name,name)));
    if (!$("plot").hidden) renderPlot(force);
}

async function renderPlot() {
    const container=$("plot-body"), stats=results.stats;
    const panels=stats.panels ?? [stats];
    const hasChart=panels.some(panel=>panel.groups.length);
    if (analyzing || measureError) return;
    const activeGroups=new Set(panels.flatMap(panel=>panel.groups.map(({group})=>group)));
    renderPlotColors([...new Set([...groupNames(),...activeGroups])].filter(group=>activeGroups.has(group)).map(group=>({group})));
    renderFactorControls();
    const signature=JSON.stringify([locale(),calculateVersion,stats,project.normalization,results.pending,results.errors]);
    if (container.dataset.signature===signature) return;
    container.dataset.signature=signature;
    const details=[...(results.errors || []),...(results.pending?.length ? [t("待确认 ROI：")+results.pending.join("、")] : []),...stats.notes];
    const notes=details.map(note=>`<p class="result-note">${esc(localize(note))}</p>`).join("");
    const summarize=stats=>stats.groups.length ? tr`<table><thead><tr><th>组别</th><th>独立重复数</th><th>均值</th><th>SD</th><th>SEM</th></tr></thead><tbody>${
        stats.groups.map(g=>`<tr><td>${esc(g.group)}</td><td>${g.n}</td><td>${num(g.mean)}</td><td>${num(g.sd)}</td><td>${num(g.sem)}</td></tr>`).join("")}</tbody></table>` : "";
    const label='<p class="placeholder">'+(analyzing ? t("正在统计…") : details.length ? t("暂无可绘制的归一化结果")
        : t("在左侧标注蛋白名并给泳道分组，完成定量后会自动尝试绘图。"))+"</p>";
    const report=panels.map((panel,index)=>{
        const heading=stats.panels ? `<h3 class="plot-target-heading">${esc(panel.target)}</h3>` : "";
        const panelNotes=stats.panels ? panel.notes.map(note=>`<p class="result-note">${esc(localize(note))}</p>`).join("") : "";
        return heading+renderPairings(panel)+renderPrismData(panel,index)+summarize(panel)+renderSignificance(panel.significance)+panelNotes;
    }).join("");
    const grouped=stats.panels && hasChart ? renderGroupedPrismData(panels) : "";
    container.innerHTML=(hasChart ? '<div class="plot-graphic"><div class="plot-tooltip" role="tooltip" hidden></div></div>' : label)
        +grouped+report+(!stats.panels || !panels.length ? notes : "");
    plotPending=hasChart;
    plotError=false;
    syncResultStatus();
    if (!hasChart) return;
    const version=calculateVersion;
    try {
        const image=await api("/api/export/svg?lang="+locale(),measurementProject());
        const source=new DOMParser().parseFromString(await image.text(),"image/svg+xml");
        if (container.dataset.signature!==signature || version!==calculateVersion) return;
        if (source.documentElement.localName!=="svg") throw new Error(t("表达图格式无效。"));
        const chart=document.importNode(source.documentElement,true);
        chart.querySelectorAll("script,foreignObject,style").forEach(node=>node.remove());
        chart.classList.add("chart");
        if (stats.panels) chart.classList.add("chart-multiple");
        chart.setAttribute("role","group");
        chart.setAttribute("aria-label",t("生物学重复散点和组均值"));
        chart.querySelectorAll("g[id^='sample-point-']").forEach(dot=>{
            const sample=sampleForPoint(dot);
            if (sample) {
                dot.setAttribute("tabindex","0");
                dot.setAttribute("aria-label",[sample.sample,...(sample.sources || []).map(localize)].join(locale()==="en" ? ", " : "，"));
            }
        });
        container.querySelector(".plot-graphic").prepend(chart);
    } catch (error) {
        if (container.dataset.signature!==signature || version!==calculateVersion) return;
        plotError=true;
        container.querySelector(".plot-graphic")?.remove();
        const message=document.createElement("p");
        message.className="result-note";
        message.textContent=t("表达图渲染失败：")+error.message;
        container.prepend(message);
    } finally {
        if (container.dataset.signature===signature && version===calculateVersion) {
            plotPending=false;
            syncResultStatus();
        }
    }
}

function renderPairings(panel) {
    const pairs=panel.pairings || [];
    if (!pairs.length) return "";
    const included=pairs.filter(pair=>pair.status==="纳入统计").length;
    const fields=["target","reference","sample","group","method","status"];
    return tr`<details class="plot-pairings"><summary>逐泳道配对预览 · ${included}/${pairs.length} 条纳入统计</summary>
        <div class="tab-view"><table><thead><tr><th>目标条带</th><th>内参条带</th><th>样品 ID</th><th>组别</th>
        <th>配对方式</th><th>结果</th></tr></thead><tbody>${pairs.map(pair=>
            "<tr>"+fields.map(field=>`<td>${esc((field==="method" || field==="status" ? localize(pair[field]) : pair[field]) || "—")}</td>`).join("")+"</tr>").join("")}</tbody></table></div></details>`;
}

function prismColumns(stats) {
    const columns=new Map(stats.groups.map(({group})=>[group,[]]));
    for (const sample of stats.samples) columns.get(sample.group)?.push(sample);
    return [...columns].map(([group,samples])=>({group,samples}));
}

function renderPrismData(stats,index) {
    const columns=prismColumns(stats);
    if (!columns.some(({samples})=>samples.length)) return "";
    const height=Math.max(...columns.map(({samples})=>samples.length));
    const headers=columns.map(({group})=>`<th scope="col">${esc(group)}</th>`).join("");
    const rows=Array.from({length:height},(_,index)=>"<tr>"+columns.map(({samples})=>{
        const sample=samples[index];
        return sample ? `<td><span class="plot-data-value" title="${esc(String(sample.value))}">${esc(Number(sample.value.toPrecision(8)))}</span>
            <small>${esc(sample.sample)}</small></td>` : "<td></td>";
    }).join("")+"</tr>").join("");
    const unit=stats.fold ? t("相对对照组倍数") : t("目标／内参比值");
    return tr`<section class="plot-data" aria-label="作图数据">
        <div class="plot-data-toolbar"><h3 >作图数据</h3><span>${unit}</span>
            <button class="compact primary" type="button" data-copy-prism="values" data-prism-index="${index}">复制到 Prism</button>
            <button class="compact" type="button" data-copy-prism="values" data-prism-index="${index}" data-prism-template title="使用已设置分析和图表的 Column .pzfx 项目">用 Prism 模板打开</button>
            <button class="compact" type="button" data-copy-prism="headers" data-prism-index="${index}">复制含组名</button>
            <button class="compact" type="button" data-copy-prism="values" data-prism-index="${index}" data-prism-relink>更改 Prism 目录</button></div>
        <div class="plot-data-table"><table aria-label="按组排列的独立重复"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table></div>
    </section>`;
}

function groupedPrismData(panels) {
    const groups=[...new Set([...groupNames(),...panels.flatMap(p=>p.groups.map(({group})=>group))])];
    const rows=panels.filter(panel=>panel.samples.length).map(panel=>({
        target:panel.target, groups:new Map(prismColumns(panel).map(({group,samples})=>[group,samples.map(({value})=>value)])),
    }));
    const counts=groups.map(group=>Math.max(0,...rows.map(row=>row.groups.get(group)?.length || 0)));
    const replicates=Math.max(0,...counts);
    const widths=counts.map(count=>count ? replicates : 0);
    return {groups,widths,rows};
}

function renderGroupedPrismData(panels) {
    const {groups,widths,rows}=groupedPrismData(panels);
    const headers=groups.map((group,index)=>widths[index] ? `<th colspan="${widths[index]}">${esc(group)}</th>` : "").join("");
    const entries=rows.map(({target,groups:values})=>`<tr><th scope="row">${esc(target)}</th>`+
        groups.map((group,index)=>Array.from({length:widths[index]},(_,i)=>{
            const value=values.get(group)?.[i];
            return `<td>${value==null ? "" : esc(Number(value.toPrecision(8)))}</td>`;
        }).join("")).join("")+"</tr>").join("");
    return tr`<section class="plot-data"><div class="plot-data-toolbar"><h3>多蛋白分组数据</h3>
        <button class="compact primary" type="button" data-copy-prism="grouped">复制到 Prism 分组表</button>
        <button class="compact" type="button" data-copy-prism="grouped" data-prism-template title="使用已设置分析和图表的 Grouped .pzfx 项目">用 Prism 模板打开</button>
        <button class="compact" type="button" data-copy-prism="grouped" data-prism-relink>更改 Prism 目录</button></div>
        <p class="subtle">Grouped 表每组有 ${Math.max(...widths)} 个重复子列。不足的子列留空。</p>
        <div class="plot-data-table"><table aria-label="按蛋白和组别排列的独立重复"><thead><tr><th>目标蛋白</th>${headers}</tr></thead>
        <tbody>${entries}</tbody></table></div></section>`;
}

let openingPrism=false;

function selectPrismDirectory(directory,message="") {
    const dialog=$("prism-dialog");
    const field=$("prism-directory");
    const status=$("prism-dialog-message");
    const browse=$("prism-browse");
    field.value=directory;
    status.textContent=message;
    dialog.returnValue="";
    browse.onclick=async()=>{
        browse.disabled=true;
        status.textContent=t("请在 Windows 文件夹窗口中选择目录。");
        try {
            const selected=await api("/api/prism/browse",{});
            if (dialog.open && selected.directory) field.value=selected.directory;
            status.textContent="";
        } catch (error) {
            status.textContent=error.message;
        } finally {
            browse.disabled=false;
        }
    };
    const chosen=new Promise(resolve=>dialog.addEventListener("close",()=>
        resolve(dialog.returnValue==="ok" ? field.value.trim() : ""),{once:true}));
    dialog.showModal();
    return chosen;
}

async function openPrismTable(payload,relink,template) {
    const open=async data=>{
        let body=data;
        if (template) {
            body=new FormData();
            body.set("payload",JSON.stringify(data));
            body.set("template",template);
        }
        const result=await api("/api/prism/open",body);
        notify(result.window==="taskbar" ? t("项目已在 Prism 打开，请点击任务栏的 Prism 图标。")
            : result.window==="started" ? t("已启动 Prism，请查看任务栏或 Prism 的提示窗口。")
            : template ? t("已用模板在 Prism 打开项目。") : t("已复制数据并发送到 Prism。"));
    };
    const link=await api("/api/prism/status");
    let directory=link.directory;
    let message="";
    if (link.linked && !relink) {
        try {
            await open(payload);
            return;
        } catch (error) {
            if (error.code!=="prism_installation") throw error;
            message=error.message;
        }
    }
    while ((directory=await selectPrismDirectory(directory,message))) {
        try {
            await open({...payload,directory});
            return;
        } catch (error) {
            if (error.code!=="prism_installation") throw error;
            message=error.message;
        }
    }
}

async function copyPrismData(format,index,relink=false,template=null) {
    if (analyzing || plotPending || measureError || plotError || openingPrism) return;
    const stats=results.stats;
    let text;
    if (format==="grouped") {
        const {groups,widths,rows}=groupedPrismData(stats.panels);
        const clean=value=>value.replace(/[\t\r\n]+/g," ");
        text=rows.map(row=>[clean(row.target),...groups.flatMap((group,i)=>
            Array.from({length:widths[i]},(_,j)=>row.groups.get(group)?.[j] ?? ""))].join("\t")).join("\n");
    } else {
        const columns=prismColumns(stats.panels?.[index] ?? stats);
        if (!columns.some(({samples})=>samples.length)) return;
        const lines=Array.from({length:Math.max(...columns.map(({samples})=>samples.length))},
            (_,index)=>columns.map(({samples})=>samples[index]?.value ?? "").join("\t"));
        if (format==="headers") lines.unshift(columns.map(({group})=>group.replace(/[\t\r\n]+/g," ")).join("\t"));
        text=lines.join("\n");
    }
    if (format==="headers") return copyPlotText(text);
    const payload={project:measurementProject(),grouped:format==="grouped",index};
    openingPrism=true;
    try {
        try {
            await copyPlotText(text);
        } catch (error) {
            fail(error);
        }
        await openPrismTable(payload,relink,template);
    } finally {
        openingPrism=false;
    }
}

async function copyPlotText(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        const field=document.createElement("textarea");
        field.value=text;
        field.style.cssText="position:fixed;left:-10000px;top:0";
        document.body.append(field);
        field.select();
        try {
            if (!document.execCommand("copy")) throw new Error(t("浏览器未允许复制到剪贴板。"));
        } finally {
            field.remove();
        }
    }
    notify(t("已复制作图数据。"));
}

function sampleForPoint(point) {
    const index=Number(point.id.slice("sample-point-".length))-1;
    const stats=results.stats;
    const samples=stats.panels ? stats.panels.filter(panel=>panel.groups.length).flatMap(panel=>panel.samples) : stats.samples;
    return samples[index];
}

function showPointTooltip(event) {
    const tooltip=$("plot-body").querySelector(".plot-tooltip");
    if (!tooltip) return;
    const point=event.target.closest("g[id^='sample-point-']");
    const sample=point && sampleForPoint(point);
    tooltip.hidden=!sample;
    if (!sample) return;
    tooltip.textContent=[`${sample.group} · ${sample.sample} · ${num(sample.value)}`,...(sample.sources || []).map(localize)].join("\n");
    const frame=tooltip.parentElement.getBoundingClientRect();
    const position=point.getBoundingClientRect();
    const x=(event.type==="focusin" ? position.right : event.clientX)-frame.left;
    const y=(event.type==="focusin" ? position.top : event.clientY)-frame.top;
    tooltip.style.left=Math.max(0,Math.min(x+10,frame.width-tooltip.offsetWidth))+"px";
    tooltip.style.top=Math.max(0,Math.min(y+10,frame.height-tooltip.offsetHeight))+"px";
}

function renderFactorControls() {
    const expanded=project.normalization.test==="two_way", field=$("plot-factor-levels");
    $("plot-factor-settings").hidden=!expanded;
    if (!expanded) return;
    const names=groupNames(), signature=JSON.stringify(names);
    if (field.dataset.groups!==signature) {
        field.dataset.groups=signature;
        field.innerHTML=names.map(name=>tr`<div class="plot-factor-entry"><span>${esc(name)}</span>
            <input data-factor="a" data-factor-group="${esc(name)}" aria-label="${esc(name)} 的因素 A 水平" placeholder="A 水平">
            <input data-factor="b" data-factor-group="${esc(name)}" aria-label="${esc(name)} 的因素 B 水平" placeholder="B 水平"></div>`).join("");
    }
    for (const input of field.querySelectorAll("input")) {
        if (document.activeElement!==input) {
            input.value=project.normalization.factors?.[input.dataset.factorGroup]?.[input.dataset.factor] || "";
        }
    }
}

function renderSignificance(test) {
    if (!test || test.method==="none") return "";
    const pvalue=p=>Number.isFinite(p) ? p.toPrecision(3) : "—";
    const effects=test.effects.map(effect=>`<p class="result-note">${esc(localize(effect.name))} · ${test.method==="welch"?"t":"F"} = ${num(effect.statistic)}
        · df ${num(effect.df)}${effect.df_error==null ? "" : ", "+num(effect.df_error)}
        · p = ${pvalue(effect.p)}${effect.effect_size==null ? "" : " · "+(test.method==="two_way"?t("偏 η²"):"η²")+" = "+num(effect.effect_size)}</p>`).join("");
    const comparisons=test.comparisons.length ? tr`<table><thead><tr><th>比较</th><th>均值差</th><th>95% CI</th><th>${test.adjustment?t("调整后 "):""}p</th></tr></thead>
        <tbody>${test.comparisons.map(c=>`<tr><td>${esc(c.first)} − ${esc(c.second)}</td><td>${num(c.difference)}</td>
        <td>${num(c.ci_low)} ～ ${num(c.ci_high)}</td><td>${pvalue(c.p)}</td></tr>`).join("")}</tbody></table>` : "";
    const notes=test.notes.map(note=>`<p class="result-note">${esc(localize(note))}</p>`).join("");
    const adjustment=test.adjustment ? `<p class="result-note">${esc(localize(test.adjustment))}</p>` : "";
    return `<details class="plot-statistics" open><summary>${esc(localize(test.label) || t("统计结果"))}</summary>${effects}${adjustment}${comparisons}${notes}</details>`;
}

function renderPlotColors(groups) {
    $("plot-color-bar").hidden=!groups.length;
    const choices=project.normalization.colors || {};
    $("reset-plot-colors").disabled=!Object.keys(choices).length;
    const container=$("plot-colors");
    const names=groups.map(group=>group.group);
    const signature=JSON.stringify(names);
    if (container.dataset.groups!==signature) {
        container.dataset.groups=signature;
        container.innerHTML=names.map(name=>tr`<div class="plot-group-color">
            <span>${esc(name)}</span>
            <input type="color" data-plot-color="${esc(name)}" aria-label="${esc(name)} 颜色">
            <input type="text" class="plot-color-hex" data-plot-color="${esc(name)}"
                aria-label="${esc(name)} HEX 颜色" placeholder="#0072b2" spellcheck="false" autocomplete="off">
        </div>`).join("");
    }
    Array.from(container.children).forEach((entry,i)=>{
        const name=names[i];
        const color=choices[name];
        const value=hexColor.test(color) ? color : defaultPlotColors[i%defaultPlotColors.length] || "#0072b2";
        const [picker,hex]=entry.querySelectorAll("input");
        picker.value=value;
        if (document.activeElement!==hex) hex.value=value;
    });
}

function download(blob,filename) {
    const url=URL.createObjectURL(blob), a=document.createElement("a");
    a.href=url;
    a.download=filename;
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),10000);
}

function setMode(next) {
    if (!doc() || next==="region" && busyAI) return;
    mode=next;
    draw();
}

function renameGroup(old, value) {
    const name=value.trim();
    if (name===old) return;
    const groups=groupNames();
    if (!name || groups.includes(name)) throw new Error(t("组名需要非空且唯一。"));
    project.groups=groups.map(group=>group===old ? name : group);
    const renameDistribution=distribution=>distribution?.map(group=>group===old ? name : group);
    if (project.sample_groups) project.sample_groups=renameDistribution(project.sample_groups);
    const renameState=state=>{
        for (const record of [...state.lanes,...state.bands]) if (record.group_name===old) record.group_name=name;
        if (state.inherited_groups) state.inherited_groups=renameDistribution(state.inherited_groups);
    };
    for (const d of project.images) {
        renameState(d);
        for (const edit of [...d.undo,...d.redo]) {
            renameState(edit.before);
            renameState(edit.after);
            if (edit.groupChange) {
                edit.groupChange.before=renameDistribution(edit.groupChange.before);
                edit.groupChange.after=renameDistribution(edit.groupChange.after);
            }
        }
    }
    for (const field of ["control","experimental"]) {
        if (project.normalization[field]===old) project.normalization[field]=name;
    }
    const colors=project.normalization.colors;
    if (colors && Object.hasOwn(colors,old)) {
        const {[old]:color,...rest}=colors;
        project.normalization.colors={...rest,[name]:color};
    }
    const factors=project.normalization.factors;
    if (factors && Object.hasOwn(factors,old)) {
        const {[old]:levels,...rest}=factors;
        project.normalization.factors={...rest,[name]:levels};
    }
    dirty=true;
    syncFields();
    draw();
    scheduleMeasure();
}

function setGroupSize(group,count) {
    const d=doc(), current=d.lanes.filter(l=>laneGroup(d,l)===group);
    const available=d.lanes.filter(l=>!laneGroup(d,l));
    if (!Number.isInteger(count) || count<0 || count>current.length+available.length) {
        throw new Error(tr`「${group}」当前最多可分配 ${current.length+available.length} 个样品。可在泳道下拉框调整其他组的样品。`);
    }
    const before=snapshot(d);
    if (count>current.length) available.slice(0,count-current.length).forEach(l=>assignLaneGroup(d,l,group));
    else current.slice(count).forEach(l=>assignLaneGroup(d,l,""));
    commitLaneDistribution(`调整 ${group} 的样品数`,before);
}

function balancedDistribution(count,groups) {
    if (!groups.length) return Array(count).fill("");
    const size=Math.floor(count/groups.length), remainder=count%groups.length;
    return groups.flatMap((group,index)=>Array(size+Number(index<remainder)).fill(group));
}

async function removeGroup(name) {
    const groups=groupNames().filter(group=>group!==name);
    const hasAssignment=image=>image && [...image.lanes,...image.bands].some(record=>record.group_name?.trim()===name);
    const redistribute=project.images.some(hasAssignment) && groups.length>0;
    if (project.images.some(hasAssignment)) {
        const effect=redistribute
            ? t("样品将按剩余组别重新均分，并同步到泳道数一致的图像。")
            : t("属于该组的样品将变为未分组。");
        if (!await chooseDialog(t("删除分组"),tr`确定删除「${name}」？${effect}`)) return;
    }
    const clearDistribution=distribution=>distribution.map(group=>group===name ? "" : group);
    const clearGroup=state=>{
        for (const record of [...state.lanes,...state.bands]) {
            if (record.group_name?.trim()===name) record.group_name="";
        }
        if (state.inherited_groups) state.inherited_groups=clearDistribution(state.inherited_groups);
    };
    for (const image of project.images) {
        clearGroup(image);
        for (const edit of [...image.undo,...image.redo]) {
            clearGroup(edit.before);
            clearGroup(edit.after);
            if (edit.groupChange) {
                edit.groupChange.before=clearDistribution(edit.groupChange.before);
                edit.groupChange.after=clearDistribution(edit.groupChange.after);
            }
        }
    }
    project.groups=groups;
    const settings=project.normalization;
    for (const field of ["control","experimental"]) {
        if (settings[field]===name) settings[field]="";
    }
    if (settings.colors) delete settings.colors[name];
    if (settings.factors) delete settings.factors[name];
    if (project.sample_groups || redistribute) {
        const count=project.sample_groups?.length || Math.max(0,...project.images.map(image=>image.lanes.length));
        setSampleDistribution(redistribute ? balancedDistribution(count,groups) : clearDistribution(project.sample_groups));
    }
    dirty=true;
    syncFields();
    draw();
    scheduleMeasure();
}

const handle=fn=>async event=>{
    try {await fn(event);}
    catch (error) {fail(error);}
};

$("import-file").addEventListener("change",handle(async({target})=>{
    const files=[...target.files];
    target.value="";
    for (const file of files) {
        try {addImage(await api("/api/import",fileBody(file)));}
        catch (error) {fail(new Error(file.name+" · "+error.message));}
    }
}));
$("demo").onclick=handle(async()=>addImage(await api("/api/demo",{})));
$("save").onclick=handle(async()=>{
    const payload=JSON.stringify(project);
    download(await api("/api/project/save",JSON.parse(payload)),"WB-Studio.wbproj");
    if (payload===JSON.stringify(project)) dirty=false;
    notify(t("项目已下载。可用「打开项目」恢复图像、ROI 和历史。"));
});
$("open-file").addEventListener("change",handle(async({target})=>{
    const file=target.files[0];
    target.value="";
    if (!file) return;
    if (dirty && !await chooseDialog(t("打开其他项目"),t("当前项目有未保存的修改。继续打开？"))) return;
    const loaded=await api("/api/project/open",fileBody(file));
    ++calculateVersion;
    clearTimeout(calculateTimer);
    analyzing=false;
    measureError=plotError=plotPending=false;
    dirty=false;
    project=loaded.state;
    project.normalization.plot_mode ??= "auto";
    results=loaded.results;
    dirty=restoreLegacySampleDistribution();
    switchImage(Math.max(0,Math.min(project.active,project.images.length-1)));
    if (dirty) scheduleMeasure();
    notify(t("已恢复项目。"));
}));
for (const kind of ["select","manual","region"]) $("mode-"+kind).onclick=()=>setMode(kind);
$("manual-draw-type").onchange=()=>{
    if (manualType()==="lane") $("show-lanes").checked=true;
    paintModes();
    overlays();
};
$("undo").onclick=()=>replay(false);
$("redo").onclick=()=>replay(true);
$("fit").onclick=fit;
$("zoom-in").onclick=()=>zoomAt(1.25);
$("zoom-out").onclick=()=>zoomAt(0.8);
for (const id of ["show-lanes","show-bands"]) $(id).onchange=overlays;
$("show-mask").onchange=({target})=>{
    if (target.checked && doc()) {
        selected=visibleMaskBands().map(key);
        if (selected.length) mode="select";
    }
    draw();
};
$("mask-radius").oninput=({target})=>{
    const bands=selectedMaskBands();
    if (!bands.length) return;
    maskPreview={image:doc().id,bands:new Set(bands.map(b=>b.band_id)),radius:target.valueAsNumber};
    $("show-mask").checked=true;
    syncMaskControl();
    if (!maskPreviewTimer) maskPreviewTimer=setTimeout(()=>{
        maskPreviewTimer=null;
        overlays();
    },70);
};
$("mask-radius").onchange=({target})=>{
    const bands=selectedMaskBands();
    if (!bands.length) return;
    const before=snapshot(doc());
    for (const band of bands) band.mask_radius=target.valueAsNumber;
    maskPreview=null;
    clearTimeout(maskPreviewTimer);
    maskPreviewTimer=null;
    commit("调整 AI Mask 范围",before,true);
    overlays();
};
$("add-lane-group").onclick=()=>{
    const groups=groupNames();
    let i=1;
    while (groups.includes("组 "+i) || groups.includes("Group "+i)) i++;
    groups.push(tr`组 ${i}`);
    project.groups=groups;
    dirty=true;
    const d=doc();
    if (d) {
        const reference=project.images.reduce((widest,image)=>image.lanes.length>widest.lanes.length ? image : widest,d);
        const before=snapshot(d);
        const prior=project.sample_groups?.length ? project.sample_groups : laneAssignments(reference);
        const next=balancedDistribution(prior.length,groups);
        setSampleDistribution(next);
        const change=JSON.stringify(prior)===JSON.stringify(next) ? null : {before:prior,after:next};
        if (!commit("均分项目的样品",before,true,change)) renderTree();
    } else {
        setSampleDistribution([]);
        renderTree();
    }
    const input=$("sample-group-list").lastElementChild.querySelector("[data-group-name]");
    input.focus();
    input.select();
};
$("sample-group-list").onchange=({target})=>{
    try {
        if (target.hasAttribute("data-group-name")) renameGroup(target.dataset.groupName,target.value);
        if (target.hasAttribute("data-group-size")) setGroupSize(target.dataset.groupSize,target.valueAsNumber);
    } catch (error) {
        fail(error);
        renderTree();
    }
};
$("sample-group-list").onclick=handle(({target})=>{
    const button=target.closest("[data-remove-group]");
    if (button) return removeGroup(button.dataset.removeGroup);
});
function renameProteinRow(d,bands,name) {
    const before=snapshot(d);
    const rowId=bands[0].manual_row_id || crypto.randomUUID();
    d.manual_row_id=rowId;
    if (d.detection_row_id===rowId) d.pending_row_protein="";
    for (const band of bands) {
        band.protein_name=name;
        band.protein_inherited=false;
        band.manual_row_id=rowId;
    }
    commit("设置本排蛋白名",before,true);
}

$("protein-row-list").onchange=({target})=>{
    const d=doc(), id=target.dataset.proteinRow;
    if (!d) return;
    if (target.hasAttribute("data-pending-protein")) {
        d.pending_row_protein=target.value.trim();
        dirty=true;
        return;
    }
    if (id===undefined) return;
    const bands=d.bands.filter(b=>(b.manual_row_id || "")===id);
    if (bands.length) renameProteinRow(d,bands,target.value.trim());
};
$("protein-row-list").onkeydown=event=>{
    if (event.key==="Enter") event.target.blur();
};
$("lane-sample-names").onchange=({target})=>{
    const d=doc();
    if (!d?.lanes.length) return;
    const input=target.value.trim(), count=d.lanes.length;
    const values=input ? input.split(/\r?\n|[,，、]/).map(value=>value.trim()) : Array(count).fill("");
    if (values.length!==count) {
        notify(tr`当前图像有 ${count} 条泳道，需按从左到右填写 ${count} 个样品 ID。`,true);
        syncBatchFields(d);
        return;
    }
    const before=snapshot(d);
    d.lanes.forEach((l,i)=>{
        l.sample_name=values[i]===String(i+1) && !laneSample(d,l) ? "" : values[i];
    });
    for (const band of d.bands) band.sample_name="";
    commit("批量设置样品 ID",before,true);
};
$("images").onclick=handle(async({target})=>{
    const rename=target.closest("[data-rename-image]"), remove=target.closest("[data-delete-image]");
    if (rename) {
        const d=project.images[Number(rename.dataset.renameImage)], dialog=$("image-name-dialog"), input=$("image-new-name");
        input.value=d.name;
        dialog.returnValue="";
        const accepted=new Promise(resolve=>dialog.addEventListener("close",()=>resolve(dialog.returnValue==="ok"),{once:true}));
        dialog.showModal();
        input.select();
        if (!await accepted || !input.value.trim()) return;
        d.original_name ??= d.name;
        const oldProtein=imageProtein(d);
        d.name=input.value.trim();
        for (const band of d.bands) {
            if (band.protein_inherited || (band.protein_inherited===undefined && oldProtein && band.protein_name===oldProtein)) {
                band.protein_name=imageProtein(d);
                band.protein_inherited=true;
            }
        }
        dirty=true;
        draw();
        scheduleMeasure();
        return;
    }
    if (remove) {
        const d=project.images[Number(remove.dataset.deleteImage)];
        if (!await chooseDialog(t("移除图像"),tr`从当前项目移除「${d.name}」及其 ROI 和定量记录？原始文件会保留。`)) return;
        const active=doc(), index=project.images.indexOf(d);
        project.images.splice(index,1);
        dirty=true;
        if (active===d) switchImage(Math.max(0,Math.min(index,project.images.length-1)));
        else {
            project.active=project.images.indexOf(active);
            draw();
        }
        scheduleMeasure();
        return;
    }
    const element=target.closest("[data-image]");
    if (element) switchImage(Number(element.dataset.image));
});
$("roi-tree").onclick=event=>{
    const element=event.target.closest("[data-tree]");
    if (!element) return;
    const id=element.dataset.tree;
    if (event.shiftKey || event.ctrlKey) {
        selected=selected.includes(id) ? selected.filter(value=>value!==id) : [...selected,id];
        draw();
    } else focus(rois().find(r=>key(r)===id));
};
$("roi-tree").onchange=({target})=>{
    const d=doc(), before=snapshot(d);
    const {laneGroup:group}=target.dataset;
    if (group!==undefined) {
        assignLaneGroup(d,d.lanes.find(l=>l.lane_id===group),target.value);
        commitLaneDistribution("设置泳道分组",before);
    }
};
$("selection").onchange=({target})=>{
    if (target.hasAttribute("data-bulk-protein")) {
        const before=snapshot(doc()), value=target.value.trim();
        if (value) {
            for (const band of selection()) {
                band.protein_name=value;
                band.protein_inherited=false;
            }
            commit("批量设置蛋白名",before,true);
        }
        return;
    }
    if (!target.dataset.roiField) return;
    try {updateROI(target.dataset.roiField,target.type==="checkbox" ? target.checked : target.value);}
    catch (error) {fail(error);renderSelection();}
};
$("selection").onkeydown=event=>{
    if (event.key==="Enter" && event.target.hasAttribute("data-bulk-protein")) event.target.blur();
};
$("table").onclick=({target})=>{
    const link=target.closest("[data-focus]");
    if (!link) return;
    const index=project.images.findIndex(d=>d.id===link.dataset.owner);
    if (index!==project.active) switchImage(index);
    const record=doc().bands.find(b=>b.band_id===link.dataset.focus);
    if (record) focus(record);
};
$("constrain").onchange=({target})=>{
    if (!doc()) return;
    const before=snapshot(doc());
    if (target.checked && doc().bands.some(b=>!within(b,laneFor(b)))) {
        target.checked=false;
        notify(t("有条带超出父泳道。请先调整位置或更改归属。"),true);
        return;
    }
    doc().constrain=target.checked;
    commit("修改父泳道边界限制",before,true);
};
$("confirm-roi").onclick=()=>{
    const before=snapshot(doc());
    doc().confirmed=true;
    doc().confirmation_source="Manual";
    commit("确认 ROI",before,true);
    notify(t("ROI 已确认，正在按当前背景与定量设置计算。"));
};
$("detect").onclick=handle(()=>detect(true));
$("equalize-row").onclick=handle(async ()=>{
    const d=doc();
    if (!d || busyAI) return;
    const bands=rowForEqualization(d), template=middleRectangle(bands);
    if (!template) return;
    const before=snapshot(d);
    const {width,height}=template;
    const resolved=await findBandCenters(d,bands.map(bandEvidence),before);
    const centers=new Map(bands.map((band,i)=>[band,resolved[i]]));
    const {changed,blocked}=equalizeBandSizes(d,bands,template,d.row_regions?.[bands[0].manual_row_id],centers);
    if (changed) commit("统一本排条带框",before,true);
    notify(tr`本排模板 ${width} × ${height} px · 更新 ${changed} 个框`
        +(blocked ? tr` · ${blocked} 个因锁定未更新` : ""));
});
$("detect-lane").onclick=()=>{
    const lane=selection().find(r=>r.lane_id);
    if (lane) setRegion(lane,lane.lane_id);
};
$("clear-region").onclick=()=>setRegion(null);
$("detect-method").onchange=({target})=>$("profile-help").hidden=target.value==="gelgenie";
$("replace-region").onchange=({target})=>{
    if (doc()) {
        doc().replace_region=target.checked;
        dirty=true;
    }
};
function setMinimum(value) {
    $("minimum").value=$("minimum-slider").value=value;
    minimumPreference=value;
    if (doc() && doc().detection_minimum!==value) {
        doc().detection_minimum=value;
        dirty=true;
    }
}
$("minimum-slider").oninput=({target})=>setMinimum(target.valueAsNumber);
$("minimum").oninput=({target})=>{
    if (target.validity.valid && Number.isInteger(target.valueAsNumber)) setMinimum(target.valueAsNumber);
};
$("minimum").onchange=({target})=>{
    const current=doc()?.detection_minimum ?? minimumPreference;
    const value=target.valueAsNumber;
    setMinimum(Number.isFinite(value) ? Math.min(Number(target.max),Math.max(Number(target.min),Math.round(value))) : current);
};
for (const [id,fn] of Object.entries({copy,split,merge,remove,clear})) $(id).onclick=handle(fn);
for (const field of $$("[data-setting]")) field.onchange=handle(()=>{
    if (!doc()) return;
    const key=field.dataset.setting, value=field.type==="number" ? (field.value==="" ? null : Number(field.value)) : field.value;
    if ((key==="radius" && (!Number.isInteger(value)||value<1||value>150)) ||
        (key==="ceiling" && value!==null && (!Number.isInteger(value)||value<1||value>=2**doc().meta.bits))) {
        syncFields();
        throw new Error(t("背景半径或强度上限超出允许范围。"));
    }
    doc().settings[key]=value;
    doc().history.push({action:"修改定量参数 · "+key,time:new Date().toISOString(),changes:[]});
    dirty=true;
    updateRaster();
    scheduleMeasure();
});
for (const [id,key] of Object.entries({"preview-mode":"view","display-low":"low","display-high":"high","display-invert":"invert","display-rgb":"rgb"})) {
    $(id).onchange=handle(({target})=>{
        if (!doc()) return;
        const value=target.type==="number" ? Number(target.value) : target.type==="checkbox" ? target.checked : target.value;
        const next={...doc().display,[key]:value};
        if (next.low<0 || next.high>100 || next.low>=next.high) {
            syncFields();
            throw new Error(t("预览百分位须介于 0 与 100 且低值小于高值。"));
        }
        doc().display=next;
        dirty=true;
        updateRaster();
    });
}
for (const field of $$("[data-norm]")) field.onchange=()=>{
    project.normalization[field.dataset.norm]=field.type==="checkbox" ? field.checked : field.value.trim();
    if (field.dataset.norm==="plot_mode") project.normalization.plot_mode_manual=field.value!=="auto";
    dirty=true;
    if (field.dataset.norm in plotDefaults) renderPlot();
    else scheduleMeasure();
};
$("plot-colors").onchange=({target})=>{
    if (!target.hasAttribute("data-plot-color")) return;
    const value="#"+target.value.trim().replace(/^#/,"").toLowerCase();
    const [picker,hex]=target.parentElement.querySelectorAll("input");
    if (!hexColor.test(value)) {
        hex.value=picker.value;
        notify(t("请输入六位 HEX 颜色代码，例如 #2A6FBB。"),true);
        return;
    }
    hex.value=value;
    project.normalization.colors={...project.normalization.colors,[target.dataset.plotColor]:value};
    dirty=true;
    renderPlot();
};
$("plot-colors").onkeydown=event=>{
    if (event.key==="Enter" && event.target.matches(".plot-color-hex")) {
        event.preventDefault();
        event.target.blur();
    }
};
$("reset-plot-colors").onclick=()=>{
    delete project.normalization.colors;
    dirty=true;
    renderPlot();
};
$("plot-factor-levels").onchange=({target})=>{
    const {factor,factorGroup}=target.dataset;
    if (!factor) return;
    const factors=project.normalization.factors || {};
    project.normalization.factors={...factors,[factorGroup]:{...factors[factorGroup],[factor]:target.value.trim()}};
    dirty=true;
    scheduleMeasure();
};
$("plot-target-checklist").onchange=()=>{
    project.normalization.plot_mode="multiple";
    project.normalization.plot_mode_manual=true;
    project.normalization.targets=[...$("plot-target-checklist").querySelectorAll("input:checked")].map(input=>input.value);
    $("plot-mode").value="multiple";
    dirty=true;
    scheduleMeasure();
};
$("plot-body").addEventListener("click",handle(event=>{
    const button=event.target.closest("[data-copy-prism]");
    if (!button) return;
    const {copyPrism:format,prismIndex}=button.dataset;
    const index=Number(prismIndex || 0);
    if (button.hasAttribute("data-prism-template")) {
        const picker=$("prism-template");
        picker.value="";
        picker.onchange=handle(()=>picker.files[0] && copyPrismData(format,index,false,picker.files[0]));
        picker.click();
        return;
    }
    return copyPrismData(format,index,button.hasAttribute("data-prism-relink"));
}));
$("plot-body").addEventListener("pointermove",showPointTooltip);
$("plot-body").addEventListener("focusin",showPointTooltip);
for (const event of ["pointerleave","focusout"]) {
    $("plot-body").addEventListener(event,()=>{
        const tooltip=$("plot-body").querySelector(".plot-tooltip");
        if (tooltip) tooltip.hidden=true;
    });
}
for (const button of $$("[data-export]")) button.onclick=handle(async()=>{
    const kind=button.dataset.export;
    download(await api("/api/export/"+kind+"?lang="+locale(),kind==="fields" ? {} : measurementProject()),
        kind==="fields" ? "WB-fields.csv" : "WB-analysis."+kind);
});
for (const tab of $$("[data-tab]")) tab.onclick=()=>{
    for (const button of $$("[data-tab]")) {
        button.setAttribute("aria-selected",String(button===tab));
        $(button.dataset.tab).hidden=button!==tab;
    }
    syncResultStatus();
    if (tab.dataset.tab==="plot") renderResults();
};
svg.addEventListener("pointerdown",down);
svg.addEventListener("pointermove",move);
svg.addEventListener("pointerup",up);
svg.addEventListener("pointercancel",up);
let stageSize={width:stage.clientWidth,height:stage.clientHeight};
new ResizeObserver(()=>{
    const next={width:stage.clientWidth,height:stage.clientHeight};
    if (doc() && (next.width!==stageSize.width || next.height!==stageSize.height)) {
        pan={x:pan.x+(next.width-stageSize.width)/2,y:pan.y+(next.height-stageSize.height)/2};
        position();
    }
    stageSize=next;
}).observe(stage);
svg.addEventListener("wheel",event=>{
    if (!doc()) return;
    event.preventDefault();
    if (gesture) return;
    const {sx,sy}=pointer(event);
    zoomAt(event.deltaY>0 ? 0.86 : 1.16,sx,sy);
},{passive:false});
window.addEventListener("keydown",event=>{
    if (!doc() || $("choice-dialog").open || event.target.closest?.("input,select,textarea")) return;
    const k=event.key.toLowerCase();
    if (k===" ") {
        event.preventDefault();
        space=true;
        stage.classList.add("space");
    } else if ((event.ctrlKey || event.metaKey) && ["z","y"].includes(k)) {
        event.preventDefault();
        replay(k==="y" || event.shiftKey);
    } else if (k.startsWith("arrow") && mode==="select" && !gesture && selection().length) {
        const [dx,dy]={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}[k];
        const step=event.shiftKey ? 10 : 1, before=snapshot(doc());
        const {ids}=movingIDs(selection());
        const original=new Map([...before.lanes,...before.bands].map(r=>[key(r),r]));
        event.preventDefault();
        applyROIMovement({ids,original,edge:"move"},dx*step,dy*step);
        commit("键盘移动 ROI",before);
    } else if (k==="delete" && selection().length) {
        event.preventDefault();
        remove().catch(fail);
    } else if (k==="escape" && mode==="region") {
        setMode("select");
    } else if (!event.ctrlKey && !event.metaKey && ["v","l","b","r"].includes(k)) {
        if (k==="l" || k==="b") $("manual-draw-type").value=k==="l" ? "nested" : "band";
        setMode({v:"select",l:"manual",b:"manual",r:"region"}[k]);
    }
});
const releaseSpace=()=>{space=false;stage.classList.remove("space");};
window.addEventListener("keyup",event=>{if(event.key===" ") releaseSpace();});
window.addEventListener("blur",releaseSpace);
window.addEventListener("beforeunload",event=>{if(dirty){event.preventDefault();event.returnValue="";}});
api("/api/status").then(status=>{
    modelAvailable=status.model;
    renderModelStatus();
    defaultPlotColors=status.plot_colors || [];
    if (!$("plot").hidden) renderPlotColors(results.stats.groups);
}).catch(fail);
function renderModelStatus() {
    if (modelAvailable!==undefined) $("model-status").textContent=modelAvailable ? t("GelGenie 就绪") : t("缺少模型权重");
}
onLanguageChange(()=>{
    notify(t("就绪"));
    renderModelStatus();
    draw();
});
syncFields();
draw();
