const workspace=document.querySelector(".blot-workspace");
const sidebar=document.querySelector(".blot-sidebar");
const divider=document.querySelector("#blot-divider");
const narrow=matchMedia("(max-width:620px)");
const storageKey="wb-blot-sidebar-size";
let sizes={}, drag;

try {
    sizes=JSON.parse(localStorage.getItem(storageKey) || "{}") || {};
} catch {
    // The divider works without stored preferences.
}

function dimensions() {
    return narrow.matches
        ? {key:"height",axis:"clientY",min:Math.min(130,Math.floor(workspace.clientHeight*.5)),
            max:Math.floor(workspace.clientHeight*.74),orientation:"horizontal"}
        : {key:"width",axis:"clientX",min:240,max:Math.min(760,workspace.clientWidth-300),orientation:"vertical"};
}

function appliedSize(key) {
    return Math.round(sidebar.getBoundingClientRect()[key]);
}

function applySize() {
    const {key,min,max,orientation}=dimensions();
    if (Number.isFinite(sizes[key])) {
        workspace.style.setProperty("--blot-sidebar-"+key,Math.min(max,Math.max(min,sizes[key]))+"px");
    }
    divider.setAttribute("aria-orientation",orientation);
    divider.setAttribute("aria-valuemin",String(min));
    divider.setAttribute("aria-valuemax",String(max));
    divider.setAttribute("aria-valuenow",String(appliedSize(key)));
}

function updateSize(value) {
    const {key,min,max}=dimensions();
    sizes[key]=Math.min(max,Math.max(min,Math.round(value)));
    applySize();
}

function saveSize() {
    try {
        localStorage.setItem(storageKey,JSON.stringify(sizes));
    } catch {
        // The size is already applied to the window.
    }
}

divider.addEventListener("pointerdown",event=>{
    if (event.button!==0) return;
    const {key,axis}=dimensions();
    drag={pointer:event.pointerId,axis,start:event[axis],size:appliedSize(key)};
    divider.focus({preventScroll:true});
    divider.setPointerCapture(event.pointerId);
    divider.classList.add("dragging");
    event.preventDefault();
});
divider.addEventListener("pointermove",event=>{
    if (drag?.pointer===event.pointerId && drag.axis===dimensions().axis) {
        updateSize(drag.size+event[drag.axis]-drag.start);
    }
});
divider.addEventListener("lostpointercapture",()=>{
    drag=null;
    divider.classList.remove("dragging");
    saveSize();
});
divider.addEventListener("keydown",event=>{
    const {key,min,max}=dimensions();
    const arrows=key==="width" ? ["ArrowLeft","ArrowRight"] : ["ArrowUp","ArrowDown"];
    const direction=arrows.indexOf(event.key);
    if (direction===-1 && event.key!=="Home" && event.key!=="End") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key==="Home") updateSize(min);
    else if (event.key==="End") updateSize(max);
    else updateSize(appliedSize(key)+(direction===0 ? -1 : 1)*(event.shiftKey ? 32 : 8));
    saveSize();
});
new ResizeObserver(applySize).observe(workspace);
applySize();
