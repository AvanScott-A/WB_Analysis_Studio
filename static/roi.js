export const box = r => ({x:r.x, y:r.y, width:r.width, height:r.height});
export const within = (r, p) => r.x >= p.x && r.y >= p.y &&
    r.x + r.width <= p.x + p.width && r.y + r.height <= p.y + p.height;
export const overlap = (a,b) => a.x < b.x+b.width && b.x < a.x+a.width &&
    a.y < b.y+b.height && b.y < a.y+a.height;
export const leftToRight = (a,b) => (2*a.x+a.width)-(2*b.x+b.width) || (2*a.y+a.height)-(2*b.y+b.height);

export function bandRows(bands) {
    const groups=new Map();
    for (const band of bands) {
        const id=band.manual_row_id || "";
        if (!groups.has(id)) groups.set(id,[]);
        groups.get(id).push(band);
    }
    const rows=[...groups].map(([id,members])=>({id,bands:members.sort(leftToRight),
        top:Math.min(...members.map(band=>2*band.y+band.height))}));
    return rows.sort((a,b)=>a.top-b.top || leftToRight(a.bands[0],b.bands[0]));
}
const limit = (value,min,max) => Math.min(max,Math.max(min,Math.round(value)));

export function splitLanes(rect, count, minWidth=1) {
    if (!Number.isInteger(count) || count<1 || rect.width<count*minWidth+count-1) return [];
    if (count===1) return [box(rect)];
    const gap=Math.min(2*Math.max(1,Math.round(rect.width/count*.08)),
        Math.floor((rect.width-count*minWidth)/(count-1)));
    const available=rect.width-gap*(count-1);
    return Array.from({length:count},(_,i)=>{
        const start=Math.round(i*available/count);
        const end=Math.round((i+1)*available/count);
        return {...box(rect),x:rect.x+start+i*gap,width:end-start};
    });
}

export function insetBand(lane) {
    const xInset=Math.max(1,Math.round(lane.width*.05));
    const yInset=Math.max(1,Math.round(lane.height*.1));
    return {x:lane.x+xInset,y:lane.y+yInset,width:lane.width-2*xInset,height:lane.height-2*yInset};
}

export function intersection(a,b) {
    const x=Math.max(a.x,b.x), y=Math.max(a.y,b.y);
    const width=Math.min(a.x+a.width,b.x+b.width)-x;
    const height=Math.min(a.y+a.height,b.y+b.height)-y;
    return width>0 && height>0 ? {x,y,width,height} : null;
}

export function fitBox(rect, boundary) {
    const width = limit(rect.width,1,boundary.width);
    const height = limit(rect.height,1,boundary.height);
    return {x:limit(rect.x,boundary.x,boundary.x+boundary.width-width),
        y:limit(rect.y,boundary.y,boundary.y+boundary.height-height),width,height};
}

export function centeredBox(anchor, width, height, boundary) {
    return fitBox({x:anchor.x+(anchor.width-width)/2,y:anchor.y+(anchor.height-height)/2,width,height},boundary);
}

export function dragBox(rect, dx, dy, edge, boundary) {
    if (edge === "move") return fitBox({...rect,x:rect.x+dx,y:rect.y+dy},boundary);
    let {x,y} = rect;
    let right=x+rect.width, bottom=y+rect.height;
    if (edge.includes("w")) x=limit(x+dx,boundary.x,right-1);
    if (edge.includes("e")) right=limit(right+dx,x+1,boundary.x+boundary.width);
    if (edge.includes("n")) y=limit(y+dy,boundary.y,bottom-1);
    if (edge.includes("s")) bottom=limit(bottom+dy,y+1,boundary.y+boundary.height);
    return {x,y,width:right-x,height:bottom-y};
}

export function transformChild(child, from, to, constrain, image) {
    const sx=to.width/from.width, sy=to.height/from.height;
    const x=Math.round(to.x+(child.x-from.x)*sx);
    const y=Math.round(to.y+(child.y-from.y)*sy);
    const right=Math.round(to.x+(child.x+child.width-from.x)*sx);
    const bottom=Math.round(to.y+(child.y+child.height-from.y)*sy);
    return fitBox({x,y,width:right-x,height:bottom-y},constrain ? to : image);
}

export function union(rectangles) {
    const x=Math.min(...rectangles.map(r=>r.x)), y=Math.min(...rectangles.map(r=>r.y));
    const right=Math.max(...rectangles.map(r=>r.x+r.width)), bottom=Math.max(...rectangles.map(r=>r.y+r.height));
    return {x,y,width:right-x,height:bottom-y};
}
