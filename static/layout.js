const workspace=document.querySelector(".workspace");
const columns={left:document.querySelector(".sidebar"),right:document.querySelector(".inspector")};
const sections={
    stage:()=>document.querySelector("#stage"),
    results:()=>document.querySelector(".results .tab-view:not([hidden])"),
    images:()=>document.querySelector("#images"),
    "roi-tree":()=>document.querySelector("#roi-tree"),
};
const minimum={left:135,right:185,stage:200,results:115,images:55,"roi-tree":70};
const preferences={};
try {
    Object.assign(preferences,JSON.parse(localStorage.getItem("wb-studio-layout") || "{}"));
} catch {
    // Resizing still works when the browser disables storage.
}

function applyColumns() {
    const style=getComputedStyle(workspace);
    const space=workspace.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-340;
    const narrow=workspace.clientWidth<=1100;
    let left=Math.max(minimum.left,preferences.left || (narrow ? 165 : 218));
    let right=Math.max(minimum.right,preferences.right || (narrow ? 248 : 292));
    if (left+right>space) {
        const free=Math.max(0,space-minimum.left-minimum.right);
        left=minimum.left+free*(left-minimum.left)/(left+right-minimum.left-minimum.right);
        right=space-left;
    }
    workspace.style.setProperty("--left-width",Math.round(left)+"px");
    workspace.style.setProperty("--right-width",Math.round(right)+"px");
}

function saveLayout() {
    try {
        localStorage.setItem("wb-studio-layout",JSON.stringify(preferences));
    } catch {
        // The current layout is already applied.
    }
}

for (const handle of document.querySelectorAll("[data-resize]")) {
    const kind=handle.dataset.resize;
    const column=columns[kind];
    const dimension=column ? "width" : "height";
    const coordinate=column ? "clientX" : "clientY";
    const direction=kind==="right" ? -1 : 1;
    const size=()=>Math.round((column || sections[kind]()).getBoundingClientRect()[dimension]);
    const update=next=>{
        const style=getComputedStyle(workspace);
        const available=workspace.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)-340;
        const limit=column ? available-columns[kind==="left" ? "right" : "left"].clientWidth : 1400;
        const value=Math.max(minimum[kind],Math.min(Math.floor(limit),Math.round(next)));
        preferences[kind]=value;
        if (column) applyColumns();
        else workspace.style.setProperty("--"+kind+"-height",value+"px");
        handle.setAttribute("aria-valuenow",String(size()));
    };
    if (!column && Number.isFinite(preferences[kind])) update(preferences[kind]);
    let drag;
    handle.addEventListener("pointerdown",event=>{
        if (event.button!==0) return;
        drag={pointer:event.pointerId,origin:event[coordinate],initial:size()};
        handle.setPointerCapture(event.pointerId);
        handle.classList.add("dragging");
        event.preventDefault();
    });
    handle.addEventListener("pointermove",event=>{
        if (drag?.pointer===event.pointerId) update(drag.initial+direction*(event[coordinate]-drag.origin));
    });
    handle.addEventListener("lostpointercapture",()=>{
        drag=null;
        handle.classList.remove("dragging");
        saveLayout();
    });
    handle.addEventListener("keydown",event=>{
        const steps=column ? {ArrowLeft:-1,ArrowRight:1} : {ArrowUp:-1,ArrowDown:1};
        if (!steps[event.key]) return;
        event.preventDefault();
        event.stopPropagation();
        update(size()+steps[event.key]*direction*(event.shiftKey ? 32 : 8));
        saveLayout();
    });
}
applyColumns();
new ResizeObserver(applyColumns).observe(workspace);
