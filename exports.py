"""Portable Excel snapshots and expression figures."""

from io import BytesIO
from math import isfinite
from pathlib import Path
import re
from threading import Lock
from xml.etree.ElementTree import Element, SubElement, register_namespace, tostring
from zipfile import ZIP_DEFLATED, ZipFile

from matplotlib import font_manager, rc_context
from matplotlib.figure import Figure
from matplotlib.lines import Line2D
import numpy as np


SPREAD = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships"
CONTENT = "http://schemas.openxmlformats.org/package/2006/content-types"
PLOT_LOCK = Lock()
PLOT_COLORS = ("#0072b2", "#d55e00", "#009e73", "#cc79a7", "#e69f00", "#56b4e9", "#6a3d9a", "#4d4d4d")
register_namespace("r", OFFICE)

QUANTIFICATION_FIELDS = {
    "protein_name": "本条带对应的蛋白名称。",
    "sample_name": "样品或生物学重复 ID。未填写时按泳道顺序为样品编号。",
    "group_name": "样品的实验分组。条带未单独设置时沿用泳道分组。",
    "quantification_method": "实际测量区域。rectangle 为矩形条带框，mask 为 AI Mask。",
    "supporting_pixels": "强度补检时满足信号阈值的支持像素数。该字段可为空。",
    "measured_area": "实际纳入定量的像素数，单位 px²。",
    "sample_inferred": "True 表示样品 ID 由软件按泳道推断。False 表示用户填写。",
    "image": "项目中显示的图像名称。",
    "channel": "用于定量的原始通道。Gray 为灰度，R、G、B 为颜色通道。",
    "polarity": "条带极性。light 为亮条带，dark 为暗条带。",
    "background_strategy": "背景校正策略。global 使用整图背景估计，local 使用条带周围的局部背景均值。",
    "background_algorithm": "全局背景估计算法。rolling 为滚动球，paraboloid 为滑动抛物线近似。",
    "radius": "估计背景的半径，单位为原图像素。",
    "mean_gray_value": "计入区域的原始像素灰度均值。",
    "integrated_density": "计入区域的原始像素灰度总和。",
    "signal_integrated_density": "按极性转换的信号总和。暗条带用有效强度上限减原灰度。",
    "background_mean": "按信号极性表示的背景均值。使用当前背景校正策略。",
    "raw_background_mean": "转换回原始灰度方向的背景均值。",
    "ctcf": "信号积分减去计入像素数乘以信号背景均值。",
    "pixel_corrected_integrated_density": "逐像素扣除全局背景估计后，在计入区域求和。",
    "corrected_integrated_density": "实际用于归一化的校正积分。全局策略取逐像素校正积分，局部策略取 CTCF。",
    "corrected_mean_signal": "扣除背景后的平均信号，等于所用校正积分除以计入像素数。",
    "saturated_pixel_count": "触及数字端点的计入像素数。暗条带检查零值，亮条带检查有效强度上限。",
    "saturation_percentage": "触及数字端点的像素数占全部计入像素数的百分比。数值为 0 至 100。",
}


def quantification_rows(rows):
    return [{field:row.get(field) for field in QUANTIFICATION_FIELDS} for row in rows]


ENGLISH_FIELDS = {
    "protein_name": "Protein assigned to this band.",
    "sample_name": "Sample or biological replicate ID. Defaults to the lane number if unspecified.",
    "group_name": "Experimental group. Inherits the lane’s group if unspecified on the band.",
    "quantification_method": "Measurement region. Rectangle uses the band box. Mask uses the AI mask.",
    "supporting_pixels": "Pixels above the signal threshold for intensity-based detection. May be blank.",
    "measured_area": "Number of pixels measured, in px².",
    "sample_inferred": "True indicates a sample ID inferred from lane order. False indicates a user-supplied ID.",
    "image": "Image name displayed in the project.",
    "channel": "Original channel used for quantification. Gray is grayscale. R, G and B are color channels.",
    "polarity": "Signal polarity. Light refers to bright bands and dark refers to dark bands.",
    "background_strategy": "Global estimates background across the image. Local uses the mean background surrounding the band.",
    "background_algorithm": "Global background estimation algorithm. Rolling is rolling ball. Paraboloid is the sliding paraboloid approximation.",
    "radius": "Background estimation radius in original image pixels.",
    "mean_gray_value": "Mean raw pixel intensity in the measured region.",
    "integrated_density": "Sum of raw pixel intensities in the measured region.",
    "signal_integrated_density": "Sum of polarity-adjusted signal. For dark bands, signal equals the intensity ceiling minus raw intensity.",
    "background_mean": "Mean polarity-adjusted background using the current correction strategy.",
    "raw_background_mean": "Mean background expressed in the original intensity direction.",
    "ctcf": "Signal integral minus the number of measured pixels times the mean signal background.",
    "pixel_corrected_integrated_density": "Sum of measured pixel values after subtracting the estimated global background pixel by pixel.",
    "corrected_integrated_density": "Corrected integral used for normalization. Global uses the pixel-corrected integral. Local uses CTCF.",
    "corrected_mean_signal": "Background-corrected mean signal, equal to the corrected integral used divided by the number of measured pixels.",
    "saturated_pixel_count": "Measured pixels at the digital limit. For dark bands, zero is checked. For bright bands, the intensity ceiling is checked.",
    "saturation_percentage": "Percentage of measured pixels at the digital limit, from 0 to 100.",
}


def field_guide(language="zh-CN"):
    columns = ("Field", "Meaning") if language == "en" else ("字段", "含义")
    return [dict(zip(columns, (field, ENGLISH_FIELDS[field] if language == "en" else meaning)))
            for field, meaning in QUANTIFICATION_FIELDS.items()]


def xml(element):
    return tostring(element, encoding="utf-8", xml_declaration=True)


def sheet(rows, columns, styles):
    root = Element("worksheet", xmlns=SPREAD)
    view = SubElement(SubElement(root, "sheetViews"), "sheetView", workbookViewId="0")
    SubElement(view, "pane", ySplit="1", topLeftCell="A2", activePane="bottomLeft", state="frozen")

    if columns:
        cols = SubElement(root, "cols")
        for index, name in enumerate(columns, 1):
            width = 76 if styles.get(name) == "2" else min(40, max(14, len(name)+2))
            SubElement(cols, "col", min=str(index), max=str(index), width=str(width), customWidth="1")
    data = SubElement(root, "sheetData")
    values_by_row = [columns, *[[row.get(key) for key in columns] for row in rows]]
    for index, values in enumerate(values_by_row):
        line = SubElement(data, "row")
        if index and "2" in styles.values():
            line.attrib.update(ht="32", customHeight="1")
        for key, value in zip(columns, values):
            c = SubElement(line, "c")
            if key in styles:
                c.set("s", styles[key])
            if isinstance(value, (int,float)) and not isinstance(value,bool) and isfinite(value):
                SubElement(c, "v").text = str(value)
            elif value is not None:
                c.set("t", "inlineStr")
                t = SubElement(SubElement(c, "is"), "t", {"xml:space":"preserve"})
                t.text = "".join(ch for ch in str(value) if ord(ch) >= 32 or ch in "\t\n\r")
    return root


def workbook_styles():
    root = Element("styleSheet", xmlns=SPREAD)
    font = SubElement(SubElement(root, "fonts", count="1"), "font")
    SubElement(font, "sz", val="11")
    SubElement(font, "name", val="Calibri")
    fills = SubElement(root, "fills", count="3")
    for pattern in ("none", "gray125"):
        SubElement(SubElement(fills, "fill"), "patternFill", patternType=pattern)
    yellow = SubElement(SubElement(fills, "fill"), "patternFill", patternType="solid")
    SubElement(yellow, "fgColor", rgb="FFFFFF00")
    SubElement(yellow, "bgColor", indexed="64")
    border = SubElement(SubElement(root, "borders", count="1"), "border")
    for side in ("left", "right", "top", "bottom", "diagonal"):
        SubElement(border, side)
    default = dict(numFmtId="0", fontId="0", fillId="0", borderId="0")
    SubElement(SubElement(root, "cellStyleXfs", count="1"), "xf", default)
    cells = SubElement(root, "cellXfs", count="3")
    SubElement(cells, "xf", default, xfId="0")
    SubElement(cells, "xf", {**default, "fillId":"2", "applyFill":"1", "xfId":"0"})
    wrap = SubElement(cells, "xf", default, xfId="0", applyAlignment="1")
    SubElement(wrap, "alignment", vertical="center", wrapText="1")
    SubElement(SubElement(root, "cellStyles", count="1"), "cellStyle", name="Normal", xfId="0", builtinId="0")
    return root


def workbook(tables):
    out = BytesIO()
    wb = Element("workbook", xmlns=SPREAD)
    sheets = SubElement(wb, "sheets")
    types = Element("Types", xmlns=CONTENT)
    for ext, media in [("rels", "application/vnd.openxmlformats-package.relationships+xml"),
                       ("xml", "application/xml")]:
        SubElement(types, "Default", Extension=ext, ContentType=media)
    prefix = "application/vnd.openxmlformats-officedocument.spreadsheetml."
    SubElement(types, "Override", PartName="/xl/workbook.xml", ContentType=prefix+"sheet.main+xml")
    package = Element("Relationships", xmlns=PACKAGE)
    SubElement(package, "Relationship", Id="rId1", Type=OFFICE+"/officeDocument", Target="xl/workbook.xml")
    relationships = Element("Relationships", xmlns=PACKAGE)
    with ZipFile(out, "w", ZIP_DEFLATED) as archive:
        for i, (title, rows) in enumerate(tables.items(), 1):
            rid = "rId"+str(i)
            file = f"worksheets/sheet{i}.xml"
            SubElement(sheets, "sheet", {"name":title, "sheetId":str(i), f"{{{OFFICE}}}id":rid})
            SubElement(relationships, "Relationship", Id=rid, Type=OFFICE+"/worksheet", Target=file)
            SubElement(types, "Override", PartName="/xl/"+file, ContentType=prefix+"worksheet+xml")
            columns, styles = {
                "Quantification": (list(QUANTIFICATION_FIELDS), {"ctcf":"1"}),
                "参数说明": (["字段", "含义"], {"含义":"2"}),
                "Field guide": (["Field", "Meaning"], {"Meaning":"2"}),
            }[title]
            archive.writestr("xl/"+file, xml(sheet(rows, columns, styles)))
        SubElement(relationships, "Relationship", Id=f"rId{len(tables)+1}", Type=OFFICE+"/styles", Target="styles.xml")
        SubElement(types, "Override", PartName="/xl/styles.xml", ContentType=prefix+"styles+xml")
        archive.writestr("xl/styles.xml", xml(workbook_styles()))
        for name, content in [("[Content_Types].xml",types), ("_rels/.rels",package),
                              ("xl/workbook.xml",wb), ("xl/_rels/workbook.xml.rels",relationships)]:
            archive.writestr(name, xml(content))
    return out.getvalue()


def chart_significance(axes, inference, groups, prefix="", language="en"):
    effects = inference.get("effects",[])
    if not effects:
        return ""
    comparisons = inference.get("comparisons",[])
    pairs = [p for p in comparisons if p["p"]<0.05 or len(comparisons)==1]
    positions = {group["group"]:i for i,group in enumerate(groups)}
    bottom,top = axes.get_ylim()
    step = (top-bottom)*0.10
    for i,pair in enumerate(sorted(pairs,key=lambda p:p["p"])[:6],1):
        a,b = sorted((positions[pair["first"]],positions[pair["second"]]))
        y = top+(i-1)*step
        bracket=axes.plot([a,a,b,b],[y,y+step*0.18,y+step*0.18,y],color="#263844",lw=0.8)[0]
        bracket.set_gid(f"{prefix}significance-{i}")
        p = pair["p"]
        marker = "****" if p<0.0001 else "***" if p<0.001 else "**" if p<0.01 else "*" if p<0.05 else "ns"
        axes.text((a+b)/2,y+step*0.22,marker,ha="center",va="bottom",fontsize=9)
    if pairs:
        axes.set_ylim(bottom,top+(min(6,len(pairs))+0.2)*step)
    names = {"组间差异":"Between-group difference", "组别":"Group", "因素 A":"Factor A", "因素 B":"Factor B"}
    return " · ".join(f'{names.get(effect["name"],effect["name"]) if language=="en" else effect["name"]} p={effect["p"]:.3g}'
                      for effect in effects)


def chart_color(name, settings, palette_order):
    colors = settings.get("colors") or {}
    chosen = colors.get(name, "") if isinstance(colors,dict) else ""
    if isinstance(chosen,str) and re.fullmatch(r"#[0-9A-Fa-f]{6}",chosen):
        return chosen
    return PLOT_COLORS[palette_order[name] % len(PLOT_COLORS)]


def draw_group(axes, stats, group, position, width, settings, color, gid, offset, clustered=False):
    points = [(index,sample["value"]) for index,sample in enumerate(stats["samples"],1)
              if sample["group"]==group["group"]]
    values = [value for _,value in points]
    style = settings.get("chart_type","points")
    key = settings.get("error","sd")
    if key not in ("sd","sem","none"):
        key = "sd"
    if style == "bars":
        bar = axes.bar(position,group["mean"],width=width,color=color,alpha=0.27,edgecolor=color,zorder=2)
        bar.patches[0].set_gid(gid+"-bar")
    elif style == "box" and len(values)>1:
        artists = axes.boxplot(values,positions=[position],widths=width*.9,showfliers=False,patch_artist=True,
            boxprops={"facecolor":color,"alpha":0.23,"edgecolor":color},medianprops={"color":"#1d3240"})
        artists["boxes"][0].set_gid(gid+"-box")
    jitter = np.linspace(-width*.22,width*.22,len(values)) if len(values)>1 else [0]
    for (index,value),jitter_offset in zip(points,jitter):
        dot = axes.scatter(position+jitter_offset,value,s=29,color=color,alpha=0.9,zorder=3,
                           edgecolors="#32434b",linewidths=0.45)
        dot.set_gid(f"sample-point-{offset+index}")
    spread = None if key=="none" else group[key]
    if clustered:
        axes.hlines(group["mean"],position-width*.38,position+width*.38,color=color,zorder=4,linewidth=2)
        if spread is not None:
            axes.errorbar(position,group["mean"],yerr=spread,fmt="none",color=color,capsize=3,zorder=4)
    elif spread is not None:
        marker,_,_ = axes.errorbar(position+0.24,group["mean"],yerr=spread,fmt="_",
                                   markersize=11,color="#1d3240",capsize=3,zorder=4)
        marker.set_gid(gid+"-error")
    else:
        axes.plot(position+0.24,group["mean"],"_",markersize=11,color="#1d3240",zorder=4)


def draw_expression_axes(axes, stats, settings, family, palette_order, language):
    for i,group in enumerate(stats["groups"]):
        color = chart_color(group["group"],settings,palette_order)
        draw_group(axes,stats,group,i,.6,settings,color,f"group-{i+1}",0)
    axes.set_xticks(range(len(stats["groups"])), [f'{group["group"]}\n(n={group["n"]})' for group in stats["groups"]],
                    fontfamily=family)
    axes.set_xlim(-0.55, len(stats["groups"])-0.45)
    significance = chart_significance(axes,stats.get("significance",{}),stats["groups"],language=language)
    title = stats["target"]+" / "+stats["reference"]
    axes.set_title(title+("\n"+significance if significance else ""), fontfamily=family)
    key = settings.get("error","sd")
    mean = "均值" if language=="zh-CN" else "mean"
    replicates = "生物学重复" if language=="zh-CN" else "Biological replicates"
    error = {"sd":" ± SD", "sem":" ± SEM"}.get(key, "")
    axes.set_xlabel(f"{replicates} · {mean}{error}", fontfamily=family)


def draw_grouped_axes(axes, panels, settings, family, palette_order, language):
    step = .76 / len(palette_order)
    centers = {name:(index-(len(palette_order)-1)/2)*step for name,index in palette_order.items()}
    legends = [Line2D([],[],marker="o",linestyle="none",color=chart_color(name,settings,palette_order),label=name)
               for name in palette_order]
    axes.legend(handles=legends,loc="upper left",bbox_to_anchor=(1,1),frameon=False,prop={"family":family})
    offset = 0
    for i,panel in enumerate(panels):
        positions = {}
        for j,group in enumerate(panel["groups"],1):
            name = group["group"]
            positions[name] = i+centers[name]
            draw_group(axes,panel,group,positions[name],step*.82,settings,chart_color(name,settings,palette_order),
                       f"panel-{i+1}-group-{j}",offset,clustered=True)
        offset += len(panel["samples"])
    bottom,top = axes.get_ylim()
    height = (top-bottom)*.075
    max_stack = 0
    for i,panel in enumerate(panels):
        comparisons = panel.get("significance",{}).get("comparisons",[])
        pairs = [pair for pair in comparisons if pair["p"]<.05 or len(comparisons)==1]
        for j,pair in enumerate(sorted(pairs,key=lambda pair:pair["p"])[:6]):
            a,b = sorted((i+centers[pair["first"]],i+centers[pair["second"]]))
            y = top+j*height
            bracket = axes.plot([a,a,b,b],[y,y+.2*height,y+.2*height,y],color="#263844",lw=.85)[0]
            bracket.set_gid(f"panel-{i+1}-significance-{j+1}")
            p = pair["p"]
            marker = "****" if p<.0001 else "***" if p<.001 else "**" if p<.01 else "*" if p<.05 else "ns"
            axes.text((a+b)/2,y+.25*height,marker,ha="center",va="bottom",fontsize=9)
        max_stack = max(max_stack,min(6,len(pairs)))
    if max_stack:
        axes.set_ylim(bottom,top+max_stack*height)
    axes.set_xticks(range(len(panels)),[panel["target"] for panel in panels],fontfamily=family)
    axes.set_xlim(-.55,len(panels)-.45)
    references = {panel["reference"] for panel in panels}
    reference = "内参：" if language=="zh-CN" else "Reference: "
    title = "各目标蛋白表达量" if language=="zh-CN" else "Expression by target"
    axes.set_title(reference+next(iter(references)) if len(references)==1 else title,fontfamily=family)


def charts(stats, settings, kind, language="en"):
    panels = stats.get("panels", [stats])
    panels = [panel for panel in panels if panel["groups"]]
    if not panels:
        raise ValueError("没有含生物学重复 ID 的有效归一化结果。")
    with PLOT_LOCK, rc_context({"svg.fonttype":"path", "pdf.fonttype":42}):
        font_path = Path("C:/Windows/Fonts/msyh.ttc")
        if font_path.exists():
            font_manager.fontManager.addfont(str(font_path))
            family = font_manager.FontProperties(fname=str(font_path)).get_name()
        else:
            family = "DejaVu Sans"
        grouped = "panels" in stats
        names = dict.fromkeys(group["group"] for panel in panels for group in panel["groups"])
        ordered = dict.fromkeys([*stats.get("group_order",[]),*names])
        palette_order = {name:i for i,name in enumerate(name for name in ordered if name in names)}
        width = max(6, 2.3+len(panels)*max(1.6,.65*len(names))) if grouped else max(5,len(names)*1.35)
        figure = Figure(figsize=(width,4.2 if grouped else 4),layout="constrained")
        axes = figure.subplots()
        if grouped:
            draw_grouped_axes(axes,panels,settings,family,palette_order,language)
        else:
            draw_expression_axes(axes,panels[0],settings,family,palette_order,language)
        fold, ratio = ("相对对照组倍数", "目标／内参比值") if language=="zh-CN" else ("Fold change", "Target / reference")
        axes.set_ylabel(fold if all(panel["fold"] for panel in panels) else ratio, fontfamily=family)
        axes.spines[["top","right"]].set_visible(False)
        axes.grid(axis="y",alpha=.17)
        buffer = BytesIO()
        figure.savefig(buffer, format=kind, dpi=220)
        return buffer.getvalue()
