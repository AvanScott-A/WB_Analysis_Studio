import {t, tr, localize, displayImageName, onLanguageChange} from "./i18n.js";
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;")
    .replaceAll(">","&gt;").replaceAll('"',"&quot;");
const values = value => value.split(/[,，]/).map(part=>part.trim());
const canvas = $("layout-canvas");
const view=$("blot-view"), surface=$("blot-surface"), guide=$("layout-guide");
let viewZoom=null, spacePan=false, panEnabled=false;
const sources = new Map();
let rows=[], conditions=[], renderVersion=0;
let typography={}, groupLine={}, manualHeader=false, figure, selection, drag, canvasOffset={x:0,y:0};
const massDefaults={unit:"show",marker:"line",markerX:0,textX:0,stroke:4,size:18};
let massOptions={...massDefaults};
let selectedFrames=new Set(), rangeAnchor;
const stripWidth=640;
const defaultRowGap=14;
let rowGap=defaultRowGap;
let frameWidth=stripWidth, manualRowOrder=false;
const widthInput=$("frame-width");
let powerpointBusy=false;
const limitWidth=value=>Math.max(Number(widthInput.min),Math.min(Number(widthInput.max),Math.round(value)));
const isHorizontal=side=>side==="left" || side==="right";
const rotationLimit=60;
const limitRotation=angle=>Math.round(Math.max(-rotationLimit,Math.min(rotationLimit,angle))*10)/10;
const textDefaults={family:"Arial",size:24,bold:false,italic:false};
const selectedRow=()=>rows.find(row=>row.key===selection?.key);
function fontStyle(kind,row) {
    const size=kind==="group" ? 32 : textDefaults.size;
    const style={...textDefaults,size,...typography[kind],...row?.fonts?.[kind]};
    const savedSize=kind==="condition" ? row?.nameSize : kind==="conditionMark" ? row?.markSize : undefined;
    if (Number.isFinite(savedSize)) style.size=savedSize;
    return style;
}
const lineStyle=(style,width=1)=>({width,pattern:"solid",...style});
const borderStyle=style=>lineStyle(style,2);
const imageRatio=row=>stripWidth/row.crop.width*(row.imageScale ?? 100)/100;
const boundedInteger=(value,min,max)=>Math.max(min,Math.min(max,Math.round(value)));
const patterns={solid:[],dashed:[8,5],dotted:[2,4]};
const undoHistory=[], redoHistory=[];
let committedLayout, sourceSignature;

function tellParent(type, payload={}) {
    if (window.opener && !window.opener.closed) window.opener.postMessage({type,...payload},location.origin);
}

function currentLayout() {
    return {
        rows:rows.map(({key,protein,sourceProtein,mass,crop,visible,divider,border,frameHeight,massY,angle,imageScale,gapBefore})=>
            ({key,protein,sourceProtein,mass,crop,visible,divider,border,frameHeight,massY,angle,imageScale,gapBefore})),
        groups:$("header-groups").value, counts:$("header-counts").value,manualHeader,conditions,typography,groupLine,massOptions,
        frameWidth,manualRowOrder,rowGap,
    };
}

function syncHistoryButtons() {
    $("undo-layout").disabled=!undoHistory.length;
    $("redo-layout").disabled=!redoHistory.length;
}

function saveLayout() {
    const layout=currentLayout(), snapshot=JSON.stringify(layout);
    if (snapshot===committedLayout) return;
    if (committedLayout) {
        undoHistory.push(committedLayout);
        if (undoHistory.length>100) undoHistory.shift();
    }
    redoHistory.length=0;
    committedLayout=snapshot;
    syncHistoryButtons();
    tellParent("wb-blot-layout-save",{layout});
}

function restoreHistory(from,to) {
    if (drag) return;
    document.activeElement?.blur();
    if (!from.length) return;
    to.push(committedLayout);
    committedLayout=from.pop();
    const layout=JSON.parse(committedLayout);
    const previous=new Map(rows.map(row=>[row.key,row]));
    rows=layout.rows.map(saved=>({...previous.get(saved.key),...saved,border:saved.border,
        imageScale:saved.imageScale,gapBefore:saved.gapBefore}));
    applyLayoutSettings(layout);
    updateWidthLimits(false);
    refreshLayout();
    syncHistoryButtons();
    tellParent("wb-blot-layout-save",{layout});
}

function defaultHeader() {
    const visible=rows.filter(row=>row.visible);
    const grouped=visible.filter(item=>item.lanes.some(lane=>lane.group));
    const row=grouped.find(item=>item.lanes.length===visible[0].lanes.length) ?? grouped[0];
    const groups=[];
    for (const lane of row?.lanes || []) {
        if (groups.at(-1)?.name===lane.group) groups.at(-1).count++;
        else groups.push({name:lane.group,count:1});
    }
    return groups.some(group=>group.name)
        ? [groups.map(g=>g.name).join(", "),groups.map(g=>g.count).join(", ")] : ["",""];
}

function isLoadingControl(row) {
    return /tub[uil]|actin|gapdh|vinculin|hsp90|(?:^|[^a-z])(?:actb?|tub[ab])(?=\d|[^a-z]|$)/i.test(row.protein+" "+row.name);
}

function median(values) {
    const sorted=[...values].sort((a,b)=>a-b);
    const middle=Math.floor(sorted.length/2);
    return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
}

function suggestRotation(row) {
    const points=[...(row.centers || [])].sort((a,b)=>a.x-b.x);
    if (points.length<3) return 0;
    const span=points.at(-1).x-points[0].x;
    if (span<Math.max(12,row.crop.width*.25)) return 0;
    const slopes=[];
    for (const [i,a] of points.entries()) {
        for (const b of points.slice(i+1)) {
            const dx=b.x-a.x;
            if (dx>=span*.15) slopes.push((b.y-a.y)/dx);
        }
    }
    if (!slopes.length) return 0;
    const slope=median(slopes);
    const intercept=median(points.map(point=>point.y-slope*point.x));
    const tolerance=Math.max(2,median(points.map(point=>point.height))*.45);
    const agreeing=points.filter(point=>Math.abs(point.y-slope*point.x-intercept)<=tolerance);
    if (agreeing.length<Math.max(3,Math.ceil(points.length*.75)) ||
        agreeing.at(-1).x-agreeing[0].x<span*.65) return 0;
    const angle=-Math.atan(slope)*180/Math.PI;
    return Math.abs(angle)>=.3 && Math.abs(angle)<=rotationLimit ? limitRotation(angle) : 0;
}

function rotatedPoint(x,y,pivot,angle) {
    const radians=angle*Math.PI/180, cos=Math.cos(radians), sin=Math.sin(radians);
    return {x:pivot.x+(x-pivot.x)*cos-(y-pivot.y)*sin,y:pivot.y+(x-pivot.x)*sin+(y-pivot.y)*cos};
}

function rotatedBounds({x,y,width,height},pivot,angle) {
    const corners=[[x,y],[x+width,y],[x+width,y+height],[x,y+height]]
        .map(([x,y])=>rotatedPoint(x,y,pivot,angle));
    return {left:Math.min(...corners.map(p=>p.x)),top:Math.min(...corners.map(p=>p.y)),
        right:Math.max(...corners.map(p=>p.x)),bottom:Math.max(...corners.map(p=>p.y))};
}

function encloseRotatedBands(row) {
    if (!row.autoAngle) return row;
    const {crop,pivot,angle,bounds}=row;
    const boxes=row.centers.map(p=>rotatedBounds({
        x:p.x-p.width/2,y:p.y-p.height/2,width:p.width,height:p.height,
    },pivot,angle));
    const right=Math.min(bounds.width,Math.ceil(Math.max(crop.x+crop.width,...boxes.map(b=>b.right))));
    const bottom=Math.min(bounds.height,Math.ceil(Math.max(crop.y+crop.height,...boxes.map(b=>b.bottom))));
    crop.x=Math.max(0,Math.floor(Math.min(crop.x,...boxes.map(b=>b.left))));
    crop.y=Math.max(0,Math.floor(Math.min(crop.y,...boxes.map(b=>b.top))));
    crop.width=right-crop.x;
    crop.height=bottom-crop.y;
    return row;
}

function bandBounds(row) {
    if (!row.bandBoxes?.length) return null;
    const boxes=row.bandBoxes.map(box=>rotatedBounds(box,row.pivot,row.angle));
    return {left:Math.min(...boxes.map(box=>box.left)),right:Math.max(...boxes.map(box=>box.right)),
        top:Math.min(...boxes.map(box=>box.top)),bottom:Math.max(...boxes.map(box=>box.bottom))};
}

function imageOrigin(row,slot,ratio) {
    const centerX=row.crop.x+row.crop.width/2;
    const centerY=row.crop.y+row.frameHeight*row.crop.width/(2*stripWidth);
    return {x:slot.x+slot.width/2-centerX*ratio,y:slot.y+slot.height/2-centerY*ratio};
}

function orientedLanes(row) {
    if (!row.angle) return row.lanes;
    const points=new Map((row.centers || []).map(point=>[point.lane,point]));
    return row.lanes.map(lane=>({...lane,center:rotatedPoint(lane.center,points.get(lane.lane)?.y ?? row.pivot.y,
        row.pivot,row.angle).x}));
}

function configureRotation(row) {
    row.pivot ||= {x:row.crop.x+row.crop.width/2,y:row.crop.y+row.crop.height/2};
    row.autoAngle=suggestRotation(row);
    row.angle=Number.isFinite(row.angle) ? limitRotation(row.angle) : row.autoAngle;
    return row;
}

function alignToLanes(row,reference) {
    const a=orientedLanes(reference),b=orientedLanes(row);
    if (a.length<2 || a.length!==b.length) return;
    const referenceSpan=a.at(-1).center-a[0].center;
    const span=b.at(-1).center-b[0].center;
    if (referenceSpan<=0 || span<=0) return;
    const width=reference.crop.width*span/referenceSpan;
    const x=b[0].center-(a[0].center-reference.crop.x)*span/referenceSpan;
    if (width<1) return;
    Object.assign(row.crop,{x,width});
    return true;
}

function centerHorizontal(group) {
    const extents=group.flatMap(row=>{
        const bands=bandBounds(row);
        const scale=stripWidth/row.crop.width;
        return bands ? [(bands.left-row.crop.x)*scale,(bands.right-row.crop.x)*scale] : [];
    });
    if (!extents.length) return;
    const shift=(Math.min(...extents)+Math.max(...extents)-stripWidth)/2;
    for (const row of group) row.crop.x+=shift*row.crop.width/stripWidth;
}

function centerAlignedRows(reference, candidates) {
    if (!reference) return;
    const aligned=[reference];
    for (const row of candidates) {
        if (row===reference) continue;
        if (alignToLanes(row,reference)) aligned.push(row);
        else centerHorizontal([row]);
    }
    if (candidates.includes(reference)) centerHorizontal(aligned);
}

function centerVertical(row, fallbackCenter) {
    const bands=bandBounds(row), scale=stripWidth/row.crop.width;
    const center=bands ? (bands.top+bands.bottom)/2 : fallbackCenter ?? row.crop.y+row.crop.height/2;
    if (bands) row.frameHeight=Math.max(row.frameHeight,Math.ceil((bands.bottom-bands.top)*imageRatio(row)));
    row.crop.height=row.frameHeight/scale;
    row.crop.y=center-row.crop.height/2;
}

function updateWidthLimits(clamp=true) {
    const required=Math.max(160,...rows.filter(row=>row.visible).map(row=>{
        const bands=bandBounds(row);
        if (!bands) return 0;
        const center=row.crop.x+row.crop.width/2;
        return Math.ceil(2*Math.max(center-bands.left,bands.right-center)*imageRatio(row));
    }));
    widthInput.min=clamp ? required : Math.min(required,frameWidth);
    widthInput.max=Math.max(1600,required);
    if (clamp) frameWidth=limitWidth(frameWidth);
    widthInput.value=frameWidth;
}

function syncCropHeight(row) {
    row.crop.height=Math.max(1,Math.min(row.bounds.height,Math.round(row.frameHeight*row.crop.width/stripWidth)));
    row.crop.y=Math.max(0,Math.min(row.bounds.height-row.crop.height,row.crop.y));
}

function loadLayout(data) {
    const received=new Map(data.rows.map(row=>[row.key,row]));
    const layout=data.layout || {};
    const signature=JSON.stringify(data.rows);
    if (signature===sourceSignature && JSON.stringify(layout)===committedLayout) return;
    sourceSignature=signature;
    manualRowOrder=layout.manualRowOrder===true;
    rows=(layout.rows || []).flatMap(saved=>{
        const source=received.get(saved.key) || [...received.values()].find(row=>row.legacyKey===saved.key);
        if (!source) return [];
        received.delete(source.key);
        const protein=saved.sourceProtein===undefined ? source.protein || saved.protein
            : saved.sourceProtein===source.protein ? saved.protein : source.protein;
        return [configureRotation({...source,...saved,key:source.key,sourceProtein:source.protein,protein,crop:{...saved.crop}})];
    });
    const added=[...received.values()].map(row=>encloseRotatedBands(configureRotation({
        ...row,sourceProtein:row.protein,crop:{...row.crop},mass:"",visible:true,divider:false,massY:0,
    })));
    const reference=(manualRowOrder ? rows[0] : [...rows,...added].find(row=>!isLoadingControl(row))) || rows[0] || added[0];
    centerAlignedRows(reference,added);
    rows.push(...added);
    if (!manualRowOrder) rows.sort((a,b)=>Number(isLoadingControl(a))-Number(isLoadingControl(b)));
    const equalHeight=Math.max(1,...rows.map(row=>{
        const bands=bandBounds(row);
        return stripWidth*Math.max(row.crop.height,bands ? bands.bottom-bands.top : 0)/row.crop.width;
    }));
    const initialHeight=rows.find(row=>row.frameHeight)?.frameHeight || equalHeight;
    for (const row of rows) {
        if (row.frameHeight) continue;
        row.frameHeight=initialHeight;
        centerVertical(row);
    }
    applyLayoutSettings(layout);
    updateWidthLimits();
    selectedFrames.clear();
    rangeAnchor=null;
    undoHistory.length=0;
    redoHistory.length=0;
    committedLayout=undefined;
    refreshLayout();
    saveLayout();
}

function applyLayoutSettings(layout) {
    frameWidth=Number.isFinite(layout.frameWidth) ? layout.frameWidth : stripWidth;
    rowGap=Number.isFinite(layout.rowGap) ? boundedInteger(layout.rowGap,0,200) : defaultRowGap;
    $("row-gap").value=rowGap;
    manualRowOrder=layout.manualRowOrder===true;
    const [groups,counts]=defaultHeader();
    manualHeader=layout.manualHeader ?? (Boolean(layout.groups?.trim())
        && (layout.groups!==groups || layout.counts!==counts));
    $("header-groups").value=manualHeader ? layout.groups ?? "" : groups;
    $("header-counts").value=manualHeader ? layout.counts ?? "" : counts;
    conditions=layout.conditions || [];
    typography={...layout.typography};
    typography.conditionMark ??= {...typography.condition};
    for (const kind of ["protein","mass"]) {
        const legacy=rows.find(row=>row.fonts?.[kind])?.fonts[kind];
        if (legacy) typography[kind]={...typography[kind],...legacy};
    }
    for (const row of rows) delete row.fonts;
    groupLine={width:3,length:100,...Object.values(layout.groupLines || {})[0],...layout.groupLine};
    $("group-line-width").value=groupLine.width;
    $("group-line-length").value=groupLine.length;
    const {x=0,...savedMass}=layout.massOptions || {};
    massOptions={...massDefaults,markerX:x,textX:x,...savedMass};
}

function refreshLayout() {
    selectedFrames=new Set(rows.filter(row=>row.visible && selectedFrames.has(row.key)).map(row=>row.key));
    syncMassControls();
    if (selection?.key && !selectedRow()?.visible) selection=null;
    syncLineSettings();
    syncRotation();
    renderControls();
    renderFigure();
}

function renderControls() {
    const openDetails=new Set(Array.from(document.querySelectorAll(".blot-controls details[open]"),detail=>detail.dataset.detailsKey));
    $("group-font").innerHTML=fontEditor("group",t("组标题字体"),"group",openDetails);
    $("protein-fonts").innerHTML=fontEditor("protein",t("蛋白标签字体"),"shared",openDetails)
        +fontEditor("mass",t("分子量字体"),"shared",openDetails);
    $("condition-rows").innerHTML=conditions.map((row,i)=>tr`<div class="blot-condition" data-condition="${i}">
        <label class="field">名称<input data-field="name" value="${esc(row.name)}" placeholder="LPS"></label>
        <label class="field">每列标记<input data-field="marks" value="${esc(row.marks)}" placeholder="−, +, −, +"></label>
        <button class="compact" type="button" data-condition-delete="${i}" aria-label="删除处理条件">×</button>
        <div class="blot-condition-options blot-pair">
            ${fontEditor("condition",t("名称字体"),i,openDetails,row,"nameSize")}
            ${fontEditor("conditionMark",t("标记字体"),i,openDetails,row,"markSize")}
        </div>
        <div class="blot-condition-options">
            <label class="field">标记间距调整 (px)<input data-field="markSpacing" type="number" min="-120" max="200"
                value="${esc(row.markSpacing ?? 0)}" title="0 保持泳道位置，正值拉开，负值收紧"></label>
        </div>
    </div>`).join("");
    const rowControls=$("layout-rows");
    rowControls.innerHTML=rows.map((row,i)=>tr`<article class="blot-row" data-row="${i}">
        <div class="row small-actions">
            <button type="button" data-move="-1" ${i===0 ? "disabled" : ""} aria-label="上移 ${esc(row.protein)}">↑ 上移</button>
            <button type="button" data-move="1" ${i===rows.length-1 ? "disabled" : ""} aria-label="下移 ${esc(row.protein)}">↓ 下移</button>
        </div>
        <div class="fields">
            <label class="field">蛋白标签<input data-field="protein" value="${esc(row.protein)}"></label>
            <label class="field">分子量 (kDa)<input data-field="mass" value="${esc(row.mass)}" placeholder="70"></label>
        </div>
        <details class="blot-fold" data-details-key="row:${esc(row.key)}" ${openDetails.has("row:"+row.key) ? "open" : ""}>
            <summary>更多条带设置</summary>
            <div class="blot-fold-body">
                <span class="subtle">${esc(displayImageName(row.name))} · ${esc(t(row.kind))}</span>
                <label class="field">与上一行间距 (px)<input data-field="gapBefore" type="number" min="0" max="200"
                    value="${esc(row.gapBefore)}" placeholder="${rowGap}" title="留空沿用组图间距。此排为首排时不应用。"></label>
                <div class="row small-actions">
                    <label class="check blot-flag"><input type="checkbox" data-field="visible" ${row.visible ? "checked" : ""}>显示</label>
                    <label class="check"><input type="checkbox" data-field="divider" ${row.divider ? "checked" : ""}>上方分隔线</label>
                </div>
                <details data-details-key="crop:${esc(row.key)}" ${openDetails.has("crop:"+row.key) ? "open" : ""}>
                    <summary>裁剪坐标（原图像素）</summary>
                    <div class="fields">
                        ${[["x",t("左")],["y",t("上")],["width",t("宽")],["height",t("高")]].map(([key,label])=>
                            `<label class="field">${label}<input type="number" step="any"
                                data-crop="${key}" value="${Math.round(row.crop[key]*100)/100}"></label>`).join("")}
                    </div>
                </details>
            </div>
        </details>
    </article>`).join("");
}

function fontEditor(kind,label,key,openDetails,row,sizeField) {
    const style=fontStyle(kind,row), detailsKey=kind+":"+key;
    const families=[...new Set(["Arial","Calibri","Times New Roman","Microsoft YaHei","SimSun",style.family])];
    return tr`<details class="blot-fold" data-font-kind="${kind}" data-details-key="${esc(detailsKey)}" ${openDetails.has(detailsKey) ? "open" : ""}>
        <summary>${label}</summary>
        <div class="blot-fold-body">
            <div class="blot-font-fields">
            <label class="field">字体<select data-font-property="family">${families.map(family=>
                `<option ${family===style.family ? "selected" : ""}>${esc(family)}</option>`).join("")}</select></label>
            <label class="field">字号 (px)<input type="number" min="8" max="72"
                ${sizeField ? tr`data-field="${sizeField}" value="${esc(row[sizeField])}" placeholder="${style.size}" title="留空使用默认字号"`
                    : `data-font-property="size" value="${style.size}"`}></label>
            </div>
            <div class="row small-actions">
                <label class="check"><input type="checkbox" data-font-property="bold" ${style.bold ? "checked" : ""}>加粗</label>
                <label class="check"><input type="checkbox" data-font-property="italic" ${style.italic ? "checked" : ""}>斜体</label>
            </div>
        </div>
    </details>`;
}

function imageFor(url) {
    if (!sources.has(url)) {
        const image=new Image();
        image.src=url;
        sources.set(url,image.decode().then(()=>image).catch(error=>{
            sources.delete(url);
            throw error;
        }));
    }
    return sources.get(url);
}

function drawFigureText(ctx,geometry,kind,text,x,y,align="left",row) {
    const font=fontStyle(kind,row);
    setFont(ctx,font);
    ctx.textAlign=align;
    ctx.textBaseline="middle";
    ctx.fillStyle="#17252a";
    ctx.fillText(text,x,y);
    if (text) geometry.objects.push({kind:"text",text,x,y,align,width:ctx.measureText(text).width,...font});
}

function setFont(ctx,{family,size,bold,italic}) {
    ctx.font=`${italic ? "italic " : ""}${bold ? "700 " : ""}${size}px "${family}", "Microsoft YaHei", sans-serif`;
}

function positionMarks(row,centers,left,right) {
    const marks=values(row.marks).slice(0,centers.length).flatMap((text,i)=>{
        const x=centers[i];
        return text && x>=left && x<=right ? [{text,x,i}] : [];
    });
    if (!row.markSpacing || marks.length<2) return marks;
    const first=marks[0], last=marks.at(-1), steps=(last.i-first.i)/2;
    const midpoint=(last.i+first.i)/2;
    // Limit the offset so marks stay in order and inside the frame.
    const lower=Math.min(0,Math.max(...marks.slice(1).map(({x,i},j)=>(1-x+marks[j].x)/(i-marks[j].i))));
    const upper=Math.max(0,Math.min(first.x-left,right-last.x)/steps);
    const spacing=Math.max(lower,Math.min(upper,row.markSpacing));
    return marks.map(mark=>({...mark,x:mark.x+(mark.i-midpoint)*spacing}));
}

function stroke(ctx,style,color,draw) {
    const {width,pattern}=lineStyle(style);
    if (!width) return;
    ctx.save();
    ctx.lineWidth=width;
    ctx.strokeStyle=color;
    ctx.setLineDash(patterns[pattern] || []);
    draw();
    ctx.restore();
}

function massLabel(row) {
    const mass=(row.mass || "").trim().replace(/\s*k(?:da|d)$/i,"");
    return mass ? mass+(massOptions.unit==="show" ? " kDa" : "") : "";
}

function drawStripImage(ctx,{image,ratio,origin,pivot,angle}) {
    ctx.translate(origin.x+pivot.x*ratio,origin.y+pivot.y*ratio);
    ctx.rotate(angle*Math.PI/180);
    ctx.drawImage(image,-pivot.x*ratio,-pivot.y*ratio,image.naturalWidth*ratio,image.naturalHeight*ratio);
}

function massMarker(ctx,geometry,x,y) {
    const marker=massOptions.marker;
    if (marker==="none") return;
    const size=massOptions.size;
    const head=size*.4;
    geometry.objects.push({kind:"marker",x,y,size,marker,stroke:massOptions.stroke});
    ctx.save();
    ctx.strokeStyle=ctx.fillStyle="#000";
    ctx.lineWidth=massOptions.stroke;
    ctx.lineJoin="round";
    ctx.beginPath();
    if (marker==="triangle") {
        ctx.moveTo(x,y);ctx.lineTo(x+size,y-head);ctx.lineTo(x+size,y+head);ctx.closePath();ctx.fill();ctx.stroke();
    } else {
        ctx.moveTo(x,y);ctx.lineTo(x+size,y);
        if (marker==="arrow") {
            ctx.moveTo(x+head,y-head*.66);ctx.lineTo(x,y);ctx.lineTo(x+head,y+head*.66);
        }
        ctx.stroke();
    }
    ctx.restore();
}

async function renderFigure() {
    const version=++renderVersion;
    const selected=rows.filter(row=>row.visible);
    const status=$("layout-status");
    $("export-layout").disabled=true;
    $("fit-blot-view").disabled=true;
    $("copy-layout-image").disabled=true;
    syncPowerPointButtons(true);
    if (!selected.length) {
        surface.hidden=true;
        figure=null;
        status.textContent=rows.length ? t("请至少勾选一条蛋白条带。") : t("请先在原工作台框选 AI 区域或绘制条带，再点击「同步工作台」。");
        return;
    }
    status.textContent=t("正在生成排版预览…");
    let images;
    try {
        images=await Promise.all(selected.map(row=>imageFor(row.url)));
    } catch {
        if (version!==renderVersion) return;
        surface.hidden=true;
        figure=null;
        status.textContent=t("无法读取原图。请保持原工作台打开，再点击「同步工作台」。");
        return;
    }
    if (version!==renderVersion) return;
    const ctx=canvas.getContext("2d");
    const measure=(kind,text,styleRows)=>{
        return Math.max(0,...text.map((value,i)=>{
            setFont(ctx,fontStyle(kind,styleRows[i]));
            return ctx.measureText(value).width;
        }));
    };
    const labelWidth=Math.max(130,Math.ceil(Math.max(measure("protein",selected.map(row=>row.protein),selected),
        measure("condition",conditions.map(row=>row.name),conditions)))+38);
    const masses=selected.map(massLabel);
    const textGap=massOptions.marker==="none" ? 0 : 28;
    const right=Math.max(100,Math.ceil(measure("mass",masses,selected))+textGap+massOptions.textX+28,
        massOptions.markerX+massOptions.size+28);
    const headerNames=values($("header-groups").value);
    const headerCounts=values($("header-counts").value).map(Number);
    const validGroups=headerNames.some(Boolean) && headerNames.length===headerCounts.length
        && headerCounts.every(count=>Number.isInteger(count) && count>0) && headerCounts.reduce((a,b)=>a+b,0)<=100;
    const first=selected[0];
    const groupLaneCount=validGroups ? headerCounts.reduce((a,b)=>a+b,0) : 0;
    const conditionCount=Math.max(0,...conditions.map(row=>row.marks.trim() ? values(row.marks).length : 0));
    const included=orientedLanes(first).filter(lane=>lane.center>=first.crop.x && lane.center<first.crop.x+first.crop.width);
    const columnCount=groupLaneCount || Math.max(included.length,conditionCount);
    // Keep the blot at its original scale while changing the visible crop on both sides.
    const imageLeft=labelWidth+(frameWidth-stripWidth)/2;
    const frameRight=labelWidth+frameWidth;
    const laneMidpoint=first.crop.x+first.crop.width/2;
    const centers=Array.from({length:columnCount},(_,i)=>included.length===columnCount
        ? labelWidth+frameWidth/2+(included[i].center-laneMidpoint)*imageRatio(first)
        : imageLeft+stripWidth*(i+.5)/columnCount);
    const stripHeights=selected.map(row=>row.frameHeight);
    const gaps=selected.slice(1).map(row=>row.gapBefore ?? rowGap);
    const groupHeight=fontStyle("group").size+18;
    const conditionHeights=conditions.map(row=>Math.max(fontStyle("condition",row).size,fontStyle("conditionMark",row).size)+7);
    const headerHeight=(validGroups ? groupHeight : 0)+conditionHeights.reduce((total,height)=>total+height,0);
    const height=Math.ceil(30+headerHeight+stripHeights.reduce((sum,value)=>sum+value,0)
        +gaps.reduce((sum,gap)=>sum+gap,0)+14+selected.filter(row=>row.divider).length*18);
    const width=frameRight+right;
    const scale=Math.min(2,12000/width,12000/height,Math.sqrt(32000000/(width*height)));
    canvas.width=Math.ceil(width*scale);
    canvas.height=Math.ceil(height*scale);
    ctx.scale(scale,scale);
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,width,height);
    const geometry={width,height,strips:[],masses:[],objects:[],images:[]};
    let y=20, start=0;
    if (validGroups) {
        for (const [i,name] of headerNames.entries()) {
            const stop=start+headerCounts[i]-1;
            const half=Math.min(25,stripWidth/columnCount*.35);
            const left=Math.max(labelWidth,centers[start]-half);
            const right=Math.min(frameRight,centers[stop]+half);
            const limitLeft=start===0 ? labelWidth : Math.max(labelWidth,(centers[start-1]+centers[start])/2);
            const limitRight=stop===centers.length-1 ? frameRight : Math.min(frameRight,(centers[stop]+centers[stop+1])/2);
            start=stop+1;
            if (right<=left) continue;
            const center=(left+right)/2;
            drawFigureText(ctx,geometry,"group",name,center,y+fontStyle("group").size/2,"center");
            const reach=(right-left)*groupLine.length/200;
            const line={x1:Math.max(limitLeft,center-reach),x2:Math.min(limitRight,center+reach),y:y+groupHeight-8};
            if (!reach || line.x2<=line.x1) continue;
            const style=lineStyle(groupLine,3);
            geometry.objects.push({kind:"line",...style,color:"17252a",x:line.x1,y:line.y,x2:line.x2,y2:line.y});
            stroke(ctx,style,"#17252a",()=>{
                ctx.beginPath();ctx.moveTo(line.x1,line.y);ctx.lineTo(line.x2,line.y);ctx.stroke();
            });
        }
        y+=groupHeight;
    }
    for (const [i,row] of conditions.entries()) {
        const conditionHeight=conditionHeights[i];
        const center=y+conditionHeight/2;
        drawFigureText(ctx,geometry,"condition",row.name,labelWidth-14,center,"right",row);
        for (const {text,x} of positionMarks(row,centers,labelWidth,frameRight)) {
            drawFigureText(ctx,geometry,"conditionMark",text,x,center,"center",row);
        }
        y+=conditionHeight;
    }
    if (headerHeight) y+=8;
    let clippedBands=false;
    selected.forEach((row,i)=>{
        if (row.divider) {
            geometry.objects.push({kind:"line",x:20,y:y+3,x2:frameRight,y2:y+3,width:1,pattern:"dashed",color:"5d696d"});
            ctx.save();
            ctx.setLineDash([8,6]);
            ctx.strokeStyle="#5d696d";
            ctx.beginPath();
            ctx.moveTo(20,y+3); ctx.lineTo(frameRight,y+3); ctx.stroke();
            ctx.restore();
            y+=18;
        }
        const height=stripHeights[i];
        const slot={key:row.key,x:labelWidth,y,width:frameWidth,height};
        geometry.strips.push(slot);
        const image=images[i], ratio=imageRatio(row), origin=imageOrigin(row,slot,ratio);
        geometry.objects.push({kind:"image",...slot,index:i,label:row.protein,line:borderStyle(row.border)});
        geometry.images.push({image,slot,ratio,origin,pivot:{...row.pivot},angle:row.angle});
        const bounds=bandBounds(row);
        if (bounds && (origin.x+bounds.left*ratio<labelWidth-.01 || origin.x+bounds.right*ratio>frameRight+.01
            || origin.y+bounds.top*ratio<y-.01 || origin.y+bounds.bottom*ratio>y+height+.01)) clippedBands=true;
        ctx.save();
        ctx.beginPath();ctx.rect(labelWidth,y,frameWidth,height);ctx.clip();
        drawStripImage(ctx,geometry.images[i]);
        ctx.restore();
        stroke(ctx,borderStyle(row.border),"#000",()=>ctx.strokeRect(labelWidth,y,frameWidth,height));
        drawFigureText(ctx,geometry,"protein",row.protein,labelWidth-14,y+height/2,"right",row);
        if (masses[i]) {
            const start=frameRight+12;
            const baseline=y+height/2+(row.massY || 0);
            const markerX=start+massOptions.markerX, textX=start+textGap+massOptions.textX;
            massMarker(ctx,geometry,markerX,baseline);
            drawFigureText(ctx,geometry,"mass",masses[i],textX,baseline,"left",row);
            if (massOptions.marker!=="none") geometry.masses.push({key:row.key,type:"mass-marker",x:markerX,y:baseline,
                width:massOptions.size,height:Math.max(8,massOptions.size*.8+massOptions.stroke)});
            geometry.masses.push({key:row.key,type:"mass-text",x:textX,y:baseline,
                width:ctx.measureText(masses[i]).width,height:fontStyle("mass",row).size});
        }
        y+=height+(gaps[i] ?? 0);
    });
    figure=geometry;
    surface.hidden=false;
    positionPreview();
    $("export-layout").disabled=false;
    $("fit-blot-view").disabled=false;
    $("copy-layout-image").disabled=false;
    syncPowerPointButtons();
    const messages=[tr`${selected.length} 条裁剪区域`];
    if (clippedBands) messages.push(t("部分条带超出边框"));
    if (centers.some(x=>x<labelWidth || x>frameRight)) messages.push(t("部分泳道位于统一边框外"));
    if ($("header-groups").value.trim() && !validGroups) messages.push(t("组标题与泳道数不匹配，暂未绘制组标题"));
    if (validGroups && groupLaneCount!==included.length) messages.push(t("表头列数与首排记录不同，已等距放置"));
    if (conditionCount>columnCount) messages.push(t("处理条件标记数超过表头列数"));
    status.textContent=messages.join(" · ");
}

function guideElement(name,attrs,parent=guide) {
    const node=document.createElementNS("http://www.w3.org/2000/svg",name);
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
    parent.append(node);
    return node;
}

function fitZoom() {
    return Math.max(.001,Math.min((view.clientWidth-32)/figure.width,(view.clientHeight-32)/figure.height));
}

function positionPreview() {
    if (!figure) return;
    const {width,height,strips}=figure;
    const slot=strips.find(item=>item.key===selection?.key);
    const row=selectedRow();
    const ratio=slot && row ? imageRatio(row) : 0;
    const ghost=(selection?.type==="image" || (drag?.type==="border" && !isHorizontal(drag.side))) && slot && {
        ...imageOrigin(row,slot,ratio),
        width:row.bounds.width*ratio,height:row.bounds.height*ratio,
    };
    const pivot=ghost && {x:ghost.x+row.pivot.x*ratio,y:ghost.y+row.pivot.y*ratio};
    const extent=ghost && rotatedBounds(ghost,pivot,row.angle);
    const zoom=viewZoom ?? fitZoom();
    const left=Math.min(0,extent?.left ?? 0)-(panEnabled ? view.clientWidth/zoom : 0);
    const top=Math.min(0,extent?.top ?? 0)-(panEnabled ? view.clientHeight/zoom : 0);
    const right=Math.max(width,extent?.right ?? width,left+(view.clientWidth-32)/zoom)+(panEnabled ? view.clientWidth/zoom : 0);
    const bottom=Math.max(height,extent?.bottom ?? height,top+(view.clientHeight-32)/zoom)+(panEnabled ? view.clientHeight/zoom : 0);
    const offset={x:-left*zoom,y:-top*zoom};
    const scroll={x:view.scrollLeft+offset.x-canvasOffset.x,y:view.scrollTop+offset.y-canvasOffset.y};
    canvasOffset=offset;
    Object.assign(surface.style,{width:(right-left)*zoom+"px",height:(bottom-top)*zoom+"px"});
    Object.assign(canvas.style,{width:width*zoom+"px",height:height*zoom+"px",left:offset.x+"px",top:offset.y+"px"});
    guide.setAttribute("width",(right-left)*zoom);
    guide.setAttribute("height",(bottom-top)*zoom);
    guide.setAttribute("viewBox",[left,top,right-left,bottom-top].join(" "));
    guide.replaceChildren();
    if (ghost) {
        const mask=guideElement("mask",{id:"outside-strips",maskUnits:"userSpaceOnUse",
            x:left,y:top,width:right-left,height:bottom-top});
        guideElement("rect",{x:left,y:top,width:right-left,height:bottom-top,fill:"white"},mask);
        for (const {x,y,width,height} of strips) guideElement("rect",{x,y,width,height,fill:"black"},mask);
        const masked=guideElement("g",{mask:"url(#outside-strips)"});
        guideElement("image",{...ghost,href:row.url,opacity:.37,style:"filter:brightness(.58)",
            transform:`rotate(${row.angle} ${pivot.x} ${pivot.y})`},masked);
    }
    const highlight={stroke:"#157771","stroke-width":2.5,fill:"none","stroke-dasharray":"5 4"};
    if (isMass(selection?.type)) {
        const mass=figure.masses.find(item=>item.key===selection.key && item.type===selection.type);
        if (mass) guideElement("rect",{x:mass.x-4,y:mass.y-mass.height/2-3,width:mass.width+8,height:mass.height+6,...highlight});
    } else if (slot || selectedFrames.size) {
        for (const {key,x,y,width,height} of strips) {
            if (key===slot?.key || selectedFrames.has(key)) {
                guideElement("rect",{x:x-3,y:y-3,width:width+6,height:height+6,...highlight});
            }
        }
    }
    if (drag?.type==="marquee" && drag.area) guideElement("rect",{...drag.area,...highlight,fill:"#15777122"});
    view.scrollLeft=Math.max(0,scroll.x);
    view.scrollTop=Math.max(0,scroll.y);
}

function selectedBorders() {
    if (selectedFrames.size) return rows.filter(row=>row.visible && selectedFrames.has(row.key));
    const row=selection?.type==="border" && selectedRow();
    return row?.visible ? [row] : [];
}

function syncLineSettings() {
    const borders=selectedBorders();
    $("line-settings").hidden=!borders.length;
    if (!borders.length) return;
    const styles=borders.map(row=>borderStyle(row.border));
    const common=field=>styles.every(style=>style[field]===styles[0][field]) ? styles[0][field] : "";
    $("line-title").textContent=borders.length>1 ? tr`条带边框 · ${borders.length} 个已选`
        : t("条带边框 · ")+borders[0].protein;
    $("line-width").value=common("width");
    $("line-width").placeholder=t("多种粗细");
    $("line-pattern").value=common("pattern");
}

function syncRotation() {
    const row=selection?.type==="image" && selectedRow();
    $("rotation-settings").hidden=!row;
    if (!row) return;
    $("rotation-title").textContent=t("条带旋转与缩放 · ")+row.protein;
    $("rotation-angle").value=row.angle;
    $("rotation-slider").value=row.angle;
    $("image-scale").value=row.imageScale ?? 100;
}

function figurePoint(clientX,clientY) {
    const rect=canvas.getBoundingClientRect();
    const x=(clientX-rect.left)*figure.width/rect.width;
    const y=(clientY-rect.top)*figure.height/rect.height;
    return {x,y,units:figure.width/rect.width};
}

const isMass=type=>type==="mass-text" || type==="mass-marker";
const massXField=type=>type==="mass-marker" ? "markerX" : "textX";

function locate(clientX,clientY) {
    if (!figure) return null;
    const {x,y,units}=figurePoint(clientX,clientY);
    const tolerance=5*units;
    for (const mass of figure.masses) {
        if (x>=mass.x-tolerance && x<=mass.x+mass.width+tolerance && Math.abs(y-mass.y)<=mass.height/2+tolerance) {
            return {type:mass.type,key:mass.key};
        }
    }
    for (const strip of figure.strips) {
        const left=x-strip.x, top=y-strip.y;
        if (left>=-tolerance && left<=strip.width+tolerance && top>=-tolerance && top<=strip.height+tolerance) {
            const distances={top:Math.abs(top),bottom:Math.abs(top-strip.height),
                left:Math.abs(left),right:Math.abs(left-strip.width)};
            const side=Object.keys(distances).reduce((a,b)=>distances[a]<=distances[b] ? a : b);
            if (distances[side]<=tolerance) {
                return {type:"border",key:strip.key,side};
            }
            return {type:"image",key:strip.key};
        }
    }
    return null;
}

function choose(next,keepFrames=false) {
    const typeChanged=selection?.type!==next?.type;
    const lineWasHidden=$("line-settings").hidden;
    if (!keepFrames) {
        selectedFrames.clear();
        rangeAnchor=["image","border"].includes(next?.type) ? next.key : null;
    }
    selection=next;
    syncLineSettings();
    syncRotation();
    if ((typeChanged && ["image","border"].includes(next?.type))
        || (lineWasHidden && !$("line-settings").hidden)) {
        document.querySelector(".blot-controls").scrollTop=0;
    }
    positionPreview();
    if (selection?.type==="image") {
        $("layout-status").textContent=t("拖动图像调整裁剪，方向键微调 1 px，Shift + 方向键微调 10 px。");
    } else if (selection?.type==="border" && isHorizontal(selection.side)) {
        $("layout-status").textContent=t("拖动左边或右边，统一调整所有条带框的宽度。");
    } else if (selectedFrames.size) {
        $("layout-status").textContent=tr`已选 ${selectedFrames.size} 个条带框，拖动任一选中框的上边或下边可调整高度。`;
    }
}

function moveCrop(row,x,y) {
    const ratio=imageRatio(row);
    const pan=(value,current,anchorSpan,visibleSpan,sourceSpan)=>{
        const near=(visibleSpan-anchorSpan)/2;
        const far=sourceSpan-(visibleSpan+anchorSpan)/2;
        return boundedInteger(value,Math.min(near,far,current),Math.max(near,far,current));
    };
    row.crop.x=pan(x,row.crop.x,row.crop.width,frameWidth/ratio,row.bounds.width);
    row.crop.y=pan(y,row.crop.y,row.frameHeight*row.crop.width/stripWidth,row.frameHeight/ratio,row.bounds.height);
    syncCropFields(row);
    renderFigure();
}

function syncCropFields(row) {
    const controls=$("layout-rows").querySelector(`[data-row="${rows.indexOf(row)}"]`);
    for (const key of ["x","y","width","height"]) {
        controls.querySelector(`[data-crop="${key}"]`).value=Math.round(row.crop[key]*100)/100;
    }
}

function resizeFrames(frames,side,delta) {
    const change=side==="top" ? -delta : delta;
    const lower=Math.max(...frames.map(({row,height})=>{
        const bands=bandBounds(row);
        return Math.max(2,bands ? Math.ceil((bands.bottom-bands.top)*imageRatio(row)) : 0)-height;
    }));
    const upper=Math.min(...frames.map(({row,height})=>Math.max(0,row.bounds.height*imageRatio(row)-height)));
    for (const {row,crop,height} of frames) {
        row.frameHeight=height+Math.max(lower,Math.min(upper,change));
        centerVertical(row,crop.y+crop.height/2);
        syncCropFields(row);
    }
    renderFigure();
}

function moveMass(row,type,x,y) {
    massOptions[massXField(type)]=Math.max(-72,Math.min(200,Math.round(x)));
    const limit=Math.max(18,row.frameHeight/2-4);
    row.massY=Math.max(-limit,Math.min(limit,Math.round(y)));
    syncMassControls();
    renderFigure();
}

view.addEventListener("pointerdown",event=>{
    if (event.button!==0) return;
    const viewport=view.getBoundingClientRect();
    if (event.clientX>=viewport.left+view.clientWidth || event.clientY>=viewport.top+view.clientHeight) return;
    event.preventDefault();
    view.focus({preventScroll:true});
    if (spacePan && figure) {
        panEnabled=true;
        positionPreview();
        drag={id:event.pointerId,type:"pan",x:event.clientX,y:event.clientY,scrollX:view.scrollLeft,scrollY:view.scrollTop};
        view.classList.add("panning");
        view.setPointerCapture(event.pointerId);
        return;
    }
    const target=locate(event.clientX,event.clientY);
    const toggle=event.ctrlKey || event.metaKey;
    const frame=target?.type==="image" || target?.type==="border";
    if (frame && (toggle || event.shiftKey)) {
        if (!selectedFrames.size && selection?.key && ["image","border"].includes(selection.type)) selectedFrames.add(selection.key);
        if (toggle) {
            if (selectedFrames.has(target.key)) selectedFrames.delete(target.key);
            else selectedFrames.add(target.key);
            rangeAnchor=target.key;
        } else {
            const keys=figure.strips.map(strip=>strip.key);
            const a=keys.indexOf(rangeAnchor || selection?.key || target.key), b=keys.indexOf(target.key);
            const start=a<0 ? b : a;
            selectedFrames=new Set(keys.slice(Math.min(start,b),Math.max(start,b)+1));
            rangeAnchor=keys[start];
        }
        choose(null,true);
        return;
    }
    const keep=target?.type==="border" && selectedFrames.has(target.key);
    choose(target,keep);
    if (!target && figure) {
        drag={id:event.pointerId,type:"marquee",x:event.clientX,y:event.clientY,
            origin:figurePoint(event.clientX,event.clientY),moved:false};
        view.setPointerCapture(event.pointerId);
        return;
    }
    if (!selection || (selection.type!=="image" && !isMass(selection.type) && !selection.side)) return;
    const row=selectedRow(), {units}=figurePoint(event.clientX,event.clientY);
    const frames=selection.side && !isHorizontal(selection.side) ? rows.filter(item=>keep ? selectedFrames.has(item.key) : item===row)
        .map(item=>({row:item,crop:{...item.crop},height:item.frameHeight})) : [];
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,crop:{...row.crop},frames,
        type:selection.type,side:selection.side,pixels:units/imageRatio(row),units,frameWidth,
        massX:massOptions[massXField(selection.type)],massY:row.massY || 0,moved:false};
    view.setPointerCapture(event.pointerId);
});
view.addEventListener("pointermove",event=>{
    if (drag?.id===event.pointerId) {
        const row=selectedRow();
        const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
        if (drag.type==="pan") {
            view.scrollLeft=drag.scrollX-dx;
            view.scrollTop=drag.scrollY-dy;
            return;
        }
        if (!drag.moved && Math.hypot(dx,dy)<3) return;
        if (!drag.moved && drag.type==="border" && !isHorizontal(drag.side)) {
            recenterForResize();
            drag.frames=drag.frames.map(({row})=>({row,crop:{...row.crop},height:row.frameHeight}));
            updateWidthLimits();
        }
        drag.moved=true;
        if (drag.type==="marquee") {
            const a=drag.origin, b=figurePoint(event.clientX,event.clientY);
            drag.area={x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)};
            positionPreview();
            return;
        }
        if (!row) return;
        if (drag.type==="image") moveCrop(row,drag.crop.x-dx*drag.pixels,drag.crop.y-dy*drag.pixels);
        if (drag.type==="border") {
            if (isHorizontal(drag.side)) setFrameWidth(drag.frameWidth+dx*drag.units*(drag.side==="left" ? -1 : 1));
            else resizeFrames(drag.frames,drag.side,dy*drag.units);
        }
        if (isMass(drag.type)) moveMass(row,drag.type,drag.massX+dx*drag.units,drag.massY+dy*drag.units);
    } else {
        const target=locate(event.clientX,event.clientY);
        view.style.cursor=target?.side ? (isHorizontal(target.side) ? "ew-resize" : "ns-resize")
            : target?.type==="image" || isMass(target?.type) ? "grab" : target ? "pointer" : "default";
    }
});
view.addEventListener("lostpointercapture",event=>{
    if (drag?.id!==event.pointerId) return;
    const {type,moved,area}=drag;
    drag=null;
    view.classList.remove("panning");
    if (!moved) return;
    if (type==="marquee") {
        selectedFrames=new Set(figure.strips.filter(item=>item.x<area.x+area.width && area.x<item.x+item.width
            && item.y<area.y+area.height && area.y<item.y+item.height).map(item=>item.key));
        rangeAnchor=selectedFrames.values().next().value;
        choose(null,true);
        return;
    }
    if (type==="image") choose(null);
    else positionPreview();
    saveLayout();
});
window.addEventListener("keydown",event=>{
    const key=event.key.toLowerCase();
    if (event.code==="Space" && event.target===view) {
        event.preventDefault();
        spacePan=true;
        view.classList.add("pan-ready");
        return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && key==="c"
        && event.target===view && !$("copy-powerpoint").disabled) {
        event.preventDefault();
        if (!event.repeat) exportPowerPoint(true);
        return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (key==="z" || key==="y")) {
        event.preventDefault();
        if (key==="y" || event.shiftKey) restoreHistory(redoHistory,undoHistory);
        else restoreHistory(undoHistory,redoHistory);
        return;
    }
    if (event.key==="Escape" && (selection || selectedFrames.size)) {
        choose(null);
        return;
    }
    if (event.target.closest?.("input,select,textarea")) return;
    const direction={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[event.key];
    const row=(selection?.type==="image" || isMass(selection?.type)) && selectedRow();
    if (!direction || !row || drag || !row.visible) return;
    event.preventDefault();
    const step=event.shiftKey ? 10 : 1;
    if (selection.type==="image") moveCrop(row,row.crop.x-step*direction[0],row.crop.y-step*direction[1]);
    else moveMass(row,selection.type,massOptions[massXField(selection.type)]+step*direction[0],(row.massY || 0)+step*direction[1]);
    saveLayout();
});
new ResizeObserver(positionPreview).observe(view);
function releasePan() {
    spacePan=false;
    view.classList.remove("pan-ready");
}
window.addEventListener("keyup",event=>{if (event.code==="Space") releasePan();});
window.addEventListener("blur",releasePan);
view.addEventListener("blur",releasePan);
view.addEventListener("wheel",event=>{
    if (!figure || drag) return;
    event.preventDefault();
    const point=figurePoint(event.clientX,event.clientY);
    const delta=event.deltaY*(event.deltaMode===1 ? 16 : event.deltaMode===2 ? view.clientHeight : 1);
    const fit=fitZoom();
    viewZoom=Math.min(fit*12,Math.max(fit*.2,(viewZoom ?? fit)*Math.exp(-delta*.0015)));
    panEnabled=true;
    positionPreview();
    const rect=canvas.getBoundingClientRect();
    view.scrollLeft+=rect.left+point.x*viewZoom-event.clientX;
    view.scrollTop+=rect.top+point.y*viewZoom-event.clientY;
},{passive:false});
$("fit-blot-view").onclick=()=>{
    viewZoom=null;
    panEnabled=false;
    positionPreview();
    view.scrollLeft=canvasOffset.x;
    view.scrollTop=canvasOffset.y;
    view.focus({preventScroll:true});
};

function rotateSelected(value) {
    const row=selection?.type==="image" && selectedRow();
    if (!row || !Number.isFinite(value)) return;
    row.angle=limitRotation(value);
    syncRotation();
    renderFigure();
}
for (const id of ["rotation-angle","rotation-slider"]) {
    $(id).addEventListener("change",event=>{
        rotateSelected(event.target.valueAsNumber);
        syncRotation();
        saveLayout();
    });
}
$("rotation-slider").oninput=event=>rotateSelected(event.target.valueAsNumber);
$("image-scale").onchange=event=>{
    const row=selectedRow(), input=event.target;
    if (!row) return;
    const value=Number.isFinite(input.valueAsNumber)
        ? boundedInteger(input.valueAsNumber,Number(input.min),Number(input.max)) : (row.imageScale ?? 100);
    input.value=value;
    if (value===(row.imageScale ?? 100)) return;
    row.imageScale=value;
    changed();
};
$("auto-rotation").onclick=()=>{
    const row=selectedRow();
    if (!row) return;
    rotateSelected(row.autoAngle);
    saveLayout();
};
const massFields={"mass-unit":"unit","mass-marker":"marker","mass-stroke":"stroke","mass-size":"size",
    "mass-marker-x":"markerX","mass-text-x":"textX"};
function syncMassControls() {
    for (const [id,field] of Object.entries(massFields)) $(id).value=massOptions[field];
}
for (const [id,field] of Object.entries(massFields)) {
    const input=$(id);
    input.onchange=()=>{
        const value=input.valueAsNumber;
        massOptions[field]=input.type==="number" ? (Number.isFinite(value)
            ? Math.max(Number(input.min),Math.min(Number(input.max),value)) : massOptions[field]) : input.value;
        syncMassControls();
        changed();
    };
}
document.querySelector(".blot-controls").addEventListener("change",event=>{
    const input=event.target, property=input.dataset.fontProperty;
    if (!property) return;
    const kind=input.closest("[data-font-kind]").dataset.fontKind;
    const condition=input.closest("[data-condition]"), strip=input.closest("[data-row]");
    const row=condition ? conditions[Number(condition.dataset.condition)] : strip ? rows[Number(strip.dataset.row)] : null;
    const styles=row ? (row.fonts ??= {}) : typography;
    const style=styles[kind] ??= {};
    if (property==="size") {
        const value=Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : fontStyle(kind,row).size;
        style.size=Math.max(8,Math.min(72,value));
        input.value=style.size;
    } else {
        style[property]=input.type==="checkbox" ? input.checked : input.value;
    }
    changed();
});
$("line-settings").addEventListener("change",event=>{
    const borders=selectedBorders(), input=event.target;
    if ((input.id==="line-width" && !Number.isFinite(input.valueAsNumber)) || !input.value) {
        syncLineSettings();
        return;
    }
    const update=input.id==="line-width"
        ? {width:Math.max(0,Math.min(12,input.valueAsNumber))}
        : {pattern:input.value};
    for (const row of borders) row.border={...borderStyle(row.border),...update};
    syncLineSettings();
    changed();
});

function changed() {
    saveLayout();
    renderFigure();
}

function recenterForResize() {
    centerAlignedRows(rows.find(row=>row.visible) || rows[0],rows);
    for (const row of rows) {
        centerVertical(row);
        syncCropFields(row);
    }
}

function setFrameWidth(value) {
    if (!Number.isFinite(value) || Math.round(value)===frameWidth) {
        widthInput.value=frameWidth;
        return;
    }
    recenterForResize();
    frameWidth=value;
    updateWidthLimits();
    renderFigure();
}

widthInput.onchange=()=>{
    setFrameWidth(widthInput.valueAsNumber);
    saveLayout();
};
$("row-gap").onchange=event=>{
    const input=event.target;
    if (Number.isFinite(input.valueAsNumber)) rowGap=boundedInteger(input.valueAsNumber,Number(input.min),Number(input.max));
    input.value=rowGap;
    for (const field of $("layout-rows").querySelectorAll('[data-field="gapBefore"]')) field.placeholder=rowGap;
    changed();
};

function changeRow(event) {
    const input=event.target, index=Number(input.closest("[data-row]").dataset.row), row=rows[index];
    if (input.dataset.fontProperty) return;
    if (input.dataset.field==="gapBefore") {
        if (Number.isFinite(input.valueAsNumber)) row.gapBefore=boundedInteger(input.valueAsNumber,Number(input.min),Number(input.max));
        else delete row.gapBefore;
        input.value=row.gapBefore ?? "";
    } else if (input.dataset.field) {
        row[input.dataset.field]=input.type==="checkbox" ? input.checked : input.value.trim();
    }
    if (input.dataset.crop) {
        const field=input.dataset.crop;
        const width=row.bounds.width, height=row.bounds.height;
        const limit={x:width-row.crop.width,y:height-row.crop.height,width:width-row.crop.x,height:height-row.crop.y};
        const min=field==="width" || field==="height" ? 1 : 0;
        const next=Number.isFinite(input.valueAsNumber) ? Math.round(input.valueAsNumber) : row.crop[field];
        row.crop[field]=Math.max(min,Math.min(limit[field],next));
        if (field==="height") row.frameHeight=stripWidth*row.crop.height/row.crop.width;
        if (field==="width") syncCropHeight(row);
        input.value=row.crop[field];
        syncCropFields(row);
    }
    changed();
}

$("layout-rows").addEventListener("change",changeRow);
$("layout-rows").addEventListener("click",event=>{
    const button=event.target.closest("[data-move]");
    if (!button) return;
    const index=Number(button.closest("[data-row]").dataset.row);
    const next=index+Number(button.dataset.move);
    [rows[index],rows[next]]=[rows[next],rows[index]];
    manualRowOrder=true;
    renderControls();
    changed();
});
$("condition-rows").addEventListener("change",event=>{
    const input=event.target, field=input.dataset.field;
    if (!field) return;
    const row=conditions[Number(input.closest("[data-condition]").dataset.condition)];
    if (input.type==="number") {
        if (Number.isFinite(input.valueAsNumber)) {
            row[field]=Math.max(Number(input.min),Math.min(Number(input.max),Math.round(input.valueAsNumber)));
        } else {
            delete row[field];
        }
        input.value=row[field] ?? (field==="markSpacing" ? 0 : "");
    } else {
        row[field]=input.value;
    }
    changed();
});
$("condition-rows").addEventListener("click",event=>{
    if (!event.target.hasAttribute("data-condition-delete")) return;
    conditions.splice(Number(event.target.dataset.conditionDelete),1);
    renderControls();
    changed();
});
$("add-condition").onclick=()=>{
    conditions.push({name:"",marks:""});
    renderControls();
    changed();
    $("condition-rows").lastElementChild.querySelector("input").focus();
};
for (const id of ["header-groups","header-counts"]) $(id).addEventListener("change",()=>{
    manualHeader=Boolean($("header-groups").value.trim() || $("header-counts").value.trim());
    changed();
});
for (const field of ["width","length"]) $("group-line-"+field).onchange=event=>{
    const input=event.target;
    if (Number.isFinite(input.valueAsNumber)) {
        groupLine[field]=Math.max(Number(input.min),Math.min(Number(input.max),input.valueAsNumber));
    }
    input.value=groupLine[field];
    changed();
};
$("refresh-sources").onclick=()=>tellParent("wb-blot-layout-request");
$("undo-layout").onclick=()=>restoreHistory(undoHistory,redoHistory);
$("redo-layout").onclick=()=>restoreHistory(redoHistory,undoHistory);
function syncPowerPointButtons(rendering=false) {
    for (const id of ["copy-powerpoint","export-powerpoint"]) $(id).disabled=powerpointBusy || rendering || !figure;
}

async function exportPowerPoint(copy) {
    if (!figure || powerpointBusy) return;
    const {width,height,objects,images}=figure;
    const form=new FormData();
    const status=$("layout-status");
    powerpointBusy=true;
    syncPowerPointButtons();
    status.textContent=t("正在生成可编辑的 PowerPoint 对象…");
    try {
        const pictureBounds=[];
        for (const [i,strip] of images.entries()) {
            const {image,ratio,origin,pivot,angle}=strip;
            const full={...origin,width:image.naturalWidth*ratio,height:image.naturalHeight*ratio};
            const center={x:origin.x+pivot.x*ratio,y:origin.y+pivot.y*ratio};
            const {left,top,right,bottom}=rotatedBounds(full,center,angle);
            const picture={x:left,y:top,width:right-left,height:bottom-top};
            pictureBounds.push(picture);
            const tile=document.createElement("canvas");
            const scale=Math.min(1/ratio,12000/Math.max(picture.width,picture.height),
                Math.sqrt(30_000_000/(picture.width*picture.height)));
            tile.width=Math.ceil(picture.width*scale);
            tile.height=Math.ceil(picture.height*scale);
            const ctx=tile.getContext("2d");
            ctx.scale(tile.width/picture.width,tile.height/picture.height);
            ctx.translate(-picture.x,-picture.y);
            drawStripImage(ctx,strip);
            const png=await new Promise(resolve=>tile.toBlob(resolve,"image/png"));
            if (!png) throw new Error(t("无法生成条带图片。"));
            form.set("strip"+i,png,"strip.png");
        }
        const editableObjects=objects.map(obj=>obj.kind==="image" ? {...obj,picture:pictureBounds[obj.index]} : obj);
        form.set("layout",JSON.stringify({width,height,objects:editableObjects}));
        const response=await fetch("/api/blot-powerpoint/"+(copy ? "copy" : "download"),{
            method:"POST",headers:{"X-WB-Studio":"1"},body:form,
        });
        if (!response.ok) {
            const result=await response.json();
            throw new Error(result.error || t("生成 PowerPoint 失败。"));
        }
        if (!copy) {
            const url=URL.createObjectURL(await response.blob()), link=document.createElement("a");
            link.href=url;
            link.download="WB-blot-layout.pptx";
            link.click();
            setTimeout(()=>URL.revokeObjectURL(url),1000);
        }
        status.textContent=copy ? t("已复制可编辑对象，可在目标 PowerPoint 幻灯片中按 Ctrl+V。")
            : t("已生成可编辑的 PowerPoint 文件。");
    } catch (error) {
        status.textContent=localize(error.message);
    } finally {
        powerpointBusy=false;
        syncPowerPointButtons($("export-layout").disabled);
    }
}

$("copy-powerpoint").onclick=()=>exportPowerPoint(true);
$("export-powerpoint").onclick=()=>exportPowerPoint(false);
$("copy-layout-image").onclick=async ()=>{
    const status=$("layout-status");
    try {
        const png=new Promise((resolve,reject)=>canvas.toBlob(blob=>{
            if (blob) resolve(blob);
            else reject(new Error(t("PNG 生成失败。")));
        },"image/png"));
        await navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
        status.textContent=t("已复制整张组图（PNG）。");
    } catch {
        status.textContent=t("浏览器无法写入图片剪贴板。可点击「导出 PNG」保存组图。");
    }
};
$("export-layout").onclick=()=>canvas.toBlob(blob=>{
    if (!blob) return;
    const url=URL.createObjectURL(blob), link=document.createElement("a");
    link.href=url;
    link.download="WB-blot-layout.png";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
},"image/png");
window.addEventListener("message",event=>{
    if (event.origin===location.origin && event.source===window.opener && event.data?.type==="wb-blot-layout-data") {
        loadLayout(event.data);
    }
});
if (window.opener) tellParent("wb-blot-layout-request");
else $("layout-status").textContent=t("请从工作台的「条带排版」按钮打开此窗口。");
onLanguageChange(()=>{
    if (window.opener || rows.length) refreshLayout();
    else $("layout-status").textContent=t("请从工作台的「条带排版」按钮打开此窗口。");
});
