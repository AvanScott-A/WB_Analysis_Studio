// Chinese source labels and their English equivalents. Brace numbers mark values supplied at runtime.
const entries = `界面语言|Interface language
Western blot 定量工作台|Western blot quantification
打开项目|Open project
保存项目|Save project
图像|Images
＋ 导入|+ Import
调整图像列表高度|Resize image list vertically
条带（蛋白）名称与分组|Band names and sample groups
样品 ID（按泳道从左到右）|Sample IDs (lanes from left to right)
例如 S01, S02, S03|e.g. S01, S02, S03
分组与样品数|Groups and sample counts
添加分组并从左到右重新均分当前图像的样品|Add a group and redistribute this image’s samples from left to right
＋ 分组|+ Group
调整样品列表高度|Resize sample list vertically
调整左侧面板宽度|Resize left panel
图像工作区|Image workspace
导入单页 TIFF、PNG 或 JPEG|Import a single-page TIFF, PNG, or JPEG
无图像|No image
在新窗口中整理和裁剪项目中的条带|Arrange and crop the project’s bands in a new window
条带排版 ↗|Blot layout ↗
选择和编辑（V）。从空白处拖框多选，按住 Shift 可追加框选。|Select and edit (V). Drag from an empty area to select multiple ROIs. Hold Shift to add to the selection.
选择|Select
手动画出条带，每个框对应一个样品（L）|Draw bands manually, one box per sample (L)
手动画条带|Draw bands
框选同一排条带，松开后立即识别，R|Draw around one band row to detect bands on release (R)
框选 AI 区域|Draw AI region
撤销|Undo
撤销 Ctrl+Z|Undo Ctrl+Z
恢复|Redo
恢复 Ctrl+Y|Redo Ctrl+Y
缩小|Zoom out
适合窗口|Fit to window
放大|Zoom in
绘制内容|Drawing mode
条带（单框）|Bands (one box each)
仅画泳道|Lanes only
画条带／补漏|Draw bands / add missing bands
条带数|Number of bands
Western blot 图像及可编辑矩形|Western blot image and editable rectangles
打开一张 Western blot 图像|Open a Western blot image
以原始像素坐标标注泳道和条带|Annotate lanes and bands in original image pixels
导入图像|Import image
打开模拟示例|Open synthetic example
调整图像工作区高度|Resize image workspace vertically
显示独立泳道框|Show separate lane boxes
条带|Bands
按原图像素同时缩小或扩大所选条带的 Mask。「AI Mask」定量使用此值。|Expand or shrink the selected band masks together in original image pixels. This offset is used for AI Mask quantification.
所选条带 AI Mask 调整范围|AI Mask offset for selected bands
分析结果|Analysis results
定量表|Quantification
表达图|Expression plot
编辑记录|Edit history
显示方式|Display mode
单个目标蛋白|Single target protein
多个目标蛋白合图|Multiple targets on one plot
表达图目标|Plot target
自动|Auto
内参蛋白|Reference protein
图形形式|Chart type
散点图|Dot plot
柱状图＋散点|Bar chart with dots
箱线图＋散点|Box plot with dots
误差棒|Error bars
无误差棒|No error bars
统计检验|Statistical test
不做检验|No test
Welch t 检验（未配对）|Welch’s unpaired t-test
单因素 ANOVA|One-way ANOVA
双因素 ANOVA|Two-way ANOVA
目标蛋白|Target protein
因素 A 名称|Factor A name
例如 基因型|e.g. Genotype
因素 B 名称|Factor B name
例如 处理|e.g. Treatment
分组颜色|Group colors
恢复默认|Reset defaults
调整结果区高度|Resize results vertically
调整右侧面板宽度|Resize right panel
识别与编辑|Detection and editing
重新识别区域|Detect region again
统一本排条带框|Match band boxes in this row
以本排面积居中的 Band 框为模板，统一同排框的长和宽|Use the existing band box at the lower median area as the size template for this row
本排模板 {0} × {1} px · 更新 {2} 个框|Row template {0} × {1} px · {2} boxes updated
统一 {0} 个框|Matched {0} band boxes
有 {0} 个框因锁定未统一|{0} boxes kept their size because the band or lane is locked
· {0} 个因锁定未更新|· {0} locked boxes or lanes left unchanged
将所选泳道设为 AI 检测区域|Use the selected lane as the AI detection region
使用选中泳道|Use selected lane
识别方式|Detection method
单排自动识别|Automatic single-row detection
仅 GelGenie 分割|GelGenie segmentation only
仅原图强度补检|Image intensity detection only
框住同一蛋白的一排条带。松手后自动定位行高并识别。|Draw around one protein row. Studio locates the row and detects bands when you release.
清除检测框|Clear detection region
更新与候选重叠的框内未锁定条带|Update unlocked bands in the region that overlap detections
最小分割区域 (px²)|Minimum segmentation area (px²)
拖动调整最小分割区域|Adjust minimum segmentation area
复制|Duplicate
拆分|Split
合并|Merge
删除|Delete
清空|Clear all
限制条带位于父泳道内|Keep bands within their parent lane
确认 ROI 并定量|Confirm ROIs and quantify
图像与背景|Image and background
定量通道|Quantification channel
信号极性|Signal polarity
暗条带|Dark bands
亮条带|Bright bands
更多背景与预览设置|More background and preview settings
强度上限|Intensity ceiling
按原始位深|Use original bit depth
半径 (px)|Radius (px)
背景估计|Background estimation
滑动抛物线（近似）|Sliding paraboloid (approximation)
定量校正|Quantification correction
全局像素校正|Global pixel correction
局部背景 CTCF|Local background CTCF
预览|Preview
原始图像|Original image
背景估计图|Estimated background
背景校正图|Background-corrected image
原始 / 校正并排对照|Original and corrected side by side
显示低百分位|Display low percentile
显示高百分位|Display high percentile
反相|Invert
RGB 合成预览|RGB composite preview
归一化与导出|Normalization and export
对照组|Control group
输入组名|Enter a group name
实验组|Experimental group
留空显示全部|Leave blank to show all
跨图像配对内参|Pair references across images
自动编号按两张图从左到右的泳道位置匹配，要求样品上样顺序一致。|Automatic IDs match lanes from left to right across both images. Samples must be loaded in the same order.
自动编号按相同泳道位置配对|Match automatic IDs by lane position
下载 CSV 定量字段的中文说明|Download the CSV quantification field guide
参数说明 CSV|Field guide CSV
就绪|Ready
滚轮缩放 · 空格拖动 · Shift 多选|Scroll to zoom · Space-drag to pan · Shift to select multiple
取消|Cancel
确认|Confirm
重命名图像|Rename image
图像名称|Image name
保存名称|Save name
连接 GraphPad Prism|Connect GraphPad Prism
选择包含 Prism 主程序的文件夹。Studio 会记住此目录。|Select the folder containing the Prism executable. Studio will remember it.
安装目录|Installation folder
浏览…|Browse…
连接并打开|Connect and open
条带排版 · WB Analysis Studio|Blot layout · WB Analysis Studio
条带排版|Blot layout
同步工作台|Sync with workbench
撤销 (Ctrl+Z)|Undo (Ctrl+Z)
重做 (Ctrl+Y)|Redo (Ctrl+Y)
重做|Redo
导出 PNG|Export PNG
复制图片|Copy image
复制到 PowerPoint|Copy to PowerPoint
下载 PPTX|Download PPTX
正在读取工作台图像…|Loading images from the workbench…
线条样式|Line style
粗细 (px)|Thickness (px)
形式|Style
多种线型|Mixed line styles
实线|Solid
虚线|Dashed
点线|Dotted
条带旋转|Rotate strip
角度 (°)|Angle (°)
原图缩放 (%)|Image scale (%)
100% 为自动排版大小。缩放以条带框中心为基准。|100% is the automatic layout size. Scaling uses the center of the strip frame.
更多旋转设置|More rotation settings
拖动调节角度|Adjust rotation angle
重新自动校平|Auto-level again
组图尺寸|Figure dimensions
条带框统一宽度 (px)|Shared strip width (px)
也可拖动图中任一条带框的左边或右边|You can also drag the left or right edge of any strip frame
条带框间距 (px)|Gap between strips (px)
分组与处理|Groups and treatments
组标题（从左到右，逗号分隔）|Group titles (left to right, comma-separated)
各组泳道数（逗号分隔）|Lanes per group (comma-separated)
组别横线长度 (%)|Group underline length (%)
组别横线粗细 (px)|Group underline thickness (px)
＋ 处理条件|+ Treatment
蛋白条带|Protein strips
分子量标注|Molecular weight labels
单位|Units
显示 kDa|Show kDa
只显示数值|Number only
更多标注设置|More label settings
指示标记|Marker
三角箭头|Triangle arrow
细箭头|Thin arrow
横线|Line
无|None
标记粗细 (px)|Marker thickness (px)
标记大小 (px)|Marker size (px)
标记左右偏移 (px)|Marker horizontal offset (px)
文字左右偏移 (px)|Text horizontal offset (px)
调整设置区和图像编辑区大小|Resize the settings and image panels
拖动调整面板大小|Drag to resize the panels
图像编辑区|Image editor
组图编辑画布|Figure editing canvas
条带裁剪预览|Blot crop preview
混合|Mixed
已选 {0} 个 Mask。拖动后应用同一偏移量。|{0} masks selected. Drag to apply the same offset to all.
请选择一条或多条带 AI Mask 的条带。|Select one or more bands with AI masks.
当前没有 AI Mask。手动画框和仅强度补检只生成矩形。|No AI masks. Manually drawn bands and intensity-only detections have rectangular ROIs.
请求失败 · HTTP|Request failed · HTTP
已导入|Imported
。自动选择|. Automatically selected 
，可在右侧调整。|. You can change it in the right panel.
恢复 ·|Redo ·
撤销 ·|Undo ·
泳道数|Number of lanes
拖框圈住条带。数量大于 1 时，从左到右等分，每个框对应一个样品。|Draw around the bands. For multiple bands, the region is divided left to right, one box per sample.
拖一个大框，从左到右生成独立泳道。|Draw a rectangle to create separate lanes from left to right.
横跨多个泳道拖框，每个相交的泳道内各生成一个条带。|Drag across lanes to create one band in each lane that intersects the rectangle.
{0} · {1} × {2} px · {3} bit/通道 · {4}|{0} · {1} × {2} px · {3} bits/channel · {4}
单排自动定量|Single row quantified automatically
补检自动定量|Intensity detections quantified
AI 自动定量|AI detections quantified
ROI 已确认|ROIs confirmed
等待确认|Awaiting confirmation
等待绘制条带|Waiting for band annotations
检测框 · ({0}, {1}) · {2} × {3} px|Detection region · ({0}, {1}) · {2} × {3} px
· 实际识别行高 {0} px|· Detected row height {0} px
· 本排矩形：{0}|· Row rectangles: {0}
· 本排有 {0} 种矩形尺寸|· This row has {0} rectangle sizes
· 请复核可能盖到相邻信号或未包住整条带的框。|· Review rectangles that may include neighboring signal or cut off part of a band.
在图像上拖框，松开鼠标后自动识别。|Drag a box on the image. Detection starts on release.
· 锁定|· Locked
AI 框选区域|AI detection region
条带框范围|Band bounds
请先导入图像。|Import an image first.
请允许 Studio 打开条带排版窗口。|Allow Studio to open the blot layout window.
填写 {0} 个 ID，逗号或换行分隔|Enter {0} IDs, separated by commas or newlines
识别泳道后可批量填写|Detect lanes to enter IDs in bulk
重命名 {0}|Rename {0}
重命名|Rename
删除 {0}|Delete {0}
从项目移除|Remove from project
等待导入图像|No images imported yet
编辑组名 {0}|Edit group name {0}
{0} 样品数|Sample count for {0}
当前图像的样品数|Sample count for this image
删除分组 {0}|Delete group {0}
删除分组|Delete group
{0} 个样品 · {1} 个未分组|{0} samples · {1} unassigned
· 项目分布为 {0} 个泳道，请核对本图分组。|· Project distribution has {0} lanes. Review this image’s groups.
识别或绘制泳道后显示样品。|Samples appear after you detect or draw lanes.
使用 AI 识别，或手动画出泳道和条带。|Detect bands with AI or draw lanes and bands manually.
样品|Sample
{0} 分组|Group for {0}
未分组|Unassigned
选中矩形查看坐标和定量。|Select a rectangle to see its coordinates and measurements.
为选中条带设置蛋白名|Set protein name for selected bands
按 Enter 或离开输入框应用|Press Enter or leave the field to apply
已选中 {0} 个 ROI。拖动任一选中框的边缘控制点可同步调整。|{0} ROIs selected. Drag a handle on any selected box to resize all selected boxes.
条带备注名|Band annotation
泳道备注名|Lane annotation
父泳道|Parent lane
蛋白名称|Protein name
生物学重复 ID|Biological replicate ID
沿用泳道设置|Inherit lane settings
组别|Group
指定内参|Assign reference
按蛋白自动配对|Pair automatically by protein
测量区域|Measurement region
矩形|Rectangle
AI Mask（可调范围）|AI Mask (adjustable)
原始积分 {0} · CTCF {1}|Raw integrated density {0} · CTCF {1}
背景 {0} · 饱和 {1}% ({2} px)|Background {0} · Saturation {1}% ({2} px)
锁定|Lock
显示|Show
泳道或其子条带已锁定。|The lane or one of its bands is locked.
移动 ROI|Move ROI
调整 ROI 大小|Resize ROI
选择操作|Choose action
条带框未覆盖泳道，请先画泳道，再拖框覆盖需要的泳道。|The band box does not overlap a lane. Draw the lanes first, then drag across the lanes you want.
泳道数量请输入 1–100 的整数。|Enter a whole lane count from 1 to 100.
大框太小，无法为指定数量的泳道留出间距。请扩大框选范围或减少泳道数。|The region is too small to space the requested lanes. Use a larger box or fewer lanes.
个泳道|lanes
个条带|bands
新建 {0} {1}|Create {0} {1}
请先解锁条带。|Unlock the band first.
请先关闭边界限制并移动条带，或调整目标泳道使其包含条带。|Disable lane constraints and move the band, or resize the destination lane to contain it.
修改|Edit
保留并转移到|Keep and move to
同时删除子条带|Delete the bands too
请先解锁子条带，或准备可容纳全部子条带的目标泳道。|Unlock the bands or prepare a destination lane that contains them all.
删除泳道|Delete lane
选中的泳道包含 {0} 个条带，请确认如何处理。|The selected lanes contain {0} bands. Choose how to handle them.
删除 ROI|Delete ROI
请先解锁所有 ROI。|Unlock all ROIs first.
清空当前图像|Clear current image
确认删除当前图像中的所有泳道及条带？|Delete all lane and band annotations in this image?
清空 ROI|Clear ROIs
复制条带|Duplicate band
分成上下两框|Split top and bottom
分成左右两框|Split left and right
该条带尺寸太小。|The band is too small to split.
拆分条带|Split band
在选定方向的中点拆分。|Split at the midpoint in the chosen direction.
合并条带|Merge bands
使用覆盖所有选中条带的矩形，继承第一个条带的注释。|Use one rectangle covering the selected bands and inherit the first band’s annotations.
GelGenie 正在运行，请稍候。|Running GelGenie…
正在识别单排条带…|Detecting bands in the selected row…
推理期间图像、参数或 ROI 已更改，请重新识别。|The image, settings, or ROIs changed during inference. Run detection again.
定位期间图像、参数或 ROI 已更改，请重试。|The image, settings, or ROIs changed while finding band centers. Try again.
灰度定位返回了无效结果。|The band center lookup returned invalid results.
已按拖选位置保存条带框，灰度自动居中暂不可用。|Band boxes were saved at the drawn positions. Automatic centering is unavailable.
单排条带补检|Single-row intensity detection
GelGenie 区域识别|GelGenie region detection
并自动定量| and automatic quantification
设置本排蛋白名|Set protein name
候选 {0} 个 · 新增 {1} · 更新 {2} · 跳过 {3}（重叠或泳道归属不明确）{4}|{0} candidates · {1} added · {2} updated · {3} skipped (overlap or ambiguous lane){4}
正在更新拖动预览…|Updating drag preview…
拖动预览 · 所用校正积分|Drag preview · Corrected integral used
另有 {0} 个条带|{0} more bands
泳道|Lane
蛋白|Protein
重复 ID|Replicate ID
矩形面积|Rectangle area
计入像素|Measured pixels
原始均值|Raw mean
背景扣除后均值|Background-corrected mean
原始积分|Raw integrated density
信号积分|Signal integral
信号背景均值|Mean signal background
所用校正积分|Corrected integral used
饱和像素|Saturated pixels
饱和 %|Saturation %
计量区域|Measured region
正在更新定量结果。当前表格可能仍显示上次的结果。|Updating quantification. The table may still show the previous results.
定量更新失败。请查看状态栏中的错误。|Quantification failed. See the status bar for the error.
部分图像定量失败，请查看状态栏。|Quantification failed for some images. See the status bar.
定量结果已更新|Quantification is up to date
正在更新表达图和配对结果。|Updating the expression plot and pairings.
表达图更新失败。|Expression plot update failed.
统计与配对结果已更新|Statistics and pairings are up to date
正在定量…|Quantifying…
确认当前图像的 ROI 后显示定量结果。|Confirm the ROIs for this image to see measurements.
时间|Time
操作|Action
前 → 后 (x, y, 宽, 高)|Before → After (x, y, width, height)
当前图像暂无编辑记录。|No edit history for this image.
自动 ·|Auto ·
先给目标条带填写蛋白名。|Enter protein names for the target bands first.
待确认 ROI：|ROIs awaiting confirmation: 
独立重复数|Independent replicates
均值|Mean
正在统计…|Calculating statistics…
暂无可绘制的归一化结果|No normalized results to plot yet
在左侧标注蛋白名并给泳道分组，完成定量后会自动尝试绘图。|Name the proteins and assign lanes to groups on the left. Studio plots the results when quantification is complete.
表达图格式无效。|The expression plot format is invalid.
生物学重复散点和组均值|Biological replicates and group means
表达图渲染失败：|Could not render expression plot: 
逐泳道配对预览 · {0}/{1} 条纳入统计|Lane-by-lane pairing preview · {0}/{1} included
目标条带|Target band
内参条带|Reference band
样品 ID|Sample ID
配对方式|Pairing method
结果|Result
相对对照组倍数|Fold change relative to control
目标／内参比值|Target/reference ratio
作图数据|Plot data
复制到 Prism|Copy to Prism
使用已设置分析和图表的 Column .pzfx 项目|Use a Column .pzfx project with analysis and graphs configured
用 Prism 模板打开|Open with Prism template
复制含组名|Copy with group names
更改 Prism 目录|Change Prism folder
按组排列的独立重复|Independent replicates by group
多蛋白分组数据|Grouped data for multiple proteins
复制到 Prism 分组表|Copy to Prism Grouped table
使用已设置分析和图表的 Grouped .pzfx 项目|Use a Grouped .pzfx project with analysis and graphs configured
Grouped 表每组有 {0} 个重复子列。不足的子列留空。|The Grouped table has {0} replicate subcolumns per group. Missing replicates are left blank.
按蛋白和组别排列的独立重复|Independent replicates by protein and group
请在 Windows 文件夹窗口中选择目录。|Select a directory in the Windows folder chooser.
项目已在 Prism 打开，请点击任务栏的 Prism 图标。|The project is open in Prism. Select Prism in the taskbar.
已启动 Prism，请查看任务栏或 Prism 的提示窗口。|Prism has started. Check the taskbar or any Prism prompt.
已用模板在 Prism 打开项目。|Opened the project in Prism using the template.
已复制数据并发送到 Prism。|Copied and sent the data to Prism.
浏览器未允许复制到剪贴板。|The browser did not allow clipboard access.
已复制作图数据。|Plot data copied.
{0} 的因素 A 水平|Factor A level for {0}
A 水平|A level
{0} 的因素 B 水平|Factor B level for {0}
B 水平|B level
偏 η²|partial η²
比较|Comparison
均值差|Mean difference
调整后|Adjusted
统计结果|Statistical results
{0} 颜色|Color for {0}
{0} HEX 颜色|HEX color for {0}
组名需要非空且唯一。|Group names must be unique and nonempty.
「{0}」当前最多可分配 {1} 个样品。可在泳道下拉框调整其他组的样品。|Up to {1} samples can currently be assigned to {0}. Use the lane dropdowns to reassign samples from other groups.
调整|Change
的样品数| sample count
当前图像的样品将按剩余组别重新均分。其他图像中属于该组的样品将变为未分组。|This image’s samples will be redistributed across the remaining groups. Samples in this group in other images will become unassigned.
样品将按剩余组别重新均分，并同步到泳道数一致的图像。|Samples will be redistributed across the remaining groups and synced to images with the same number of lanes.
属于该组的样品将变为未分组。|Samples in this group will become unassigned.
确定删除「{0}」？{1}|Delete {0}? {1}
项目已下载。可用「打开项目」恢复图像、ROI 和历史。|Project downloaded. Use Open project to restore its images, ROIs, and edit history.
打开其他项目|Open another project
当前项目有未保存的修改。继续打开？|This project has unsaved changes. Open another project anyway?
已恢复项目。|Project restored.
调整 AI Mask 范围|Adjust AI Mask offset
均分当前图像的样品|Redistribute samples in the current image
均分项目的样品|Redistribute samples across the project
当前图像有 {0} 条泳道，需按从左到右填写 {1} 个样品 ID。|This image has {0} lanes. Enter {1} sample IDs from left to right.
批量设置样品 ID|Set sample IDs in bulk
移除图像|Remove image
从当前项目移除「{0}」及其 ROI 和定量记录？原始文件会保留。|Remove {0}, its ROIs, and its measurements from this project? The original file will be kept.
设置泳道分组|Assign lane group
批量设置蛋白名|Set protein names in bulk
有条带超出父泳道。请先调整位置或更改归属。|Some bands extend beyond their parent lane. Move them or change their lane assignment first.
修改父泳道边界限制|Edit parent lane constraint
确认 ROI|Confirm ROIs
第 {0} 排蛋白名|Row {0} protein name
填写蛋白名以用于统计和排版|Enter a protein name for analysis and layout
条带排|Band row
ROI 已确认，正在按当前背景与定量设置计算。|ROIs confirmed. Quantifying with the current background and measurement settings.
背景半径或强度上限超出允许范围。|The background radius or intensity ceiling is out of range.
修改定量参数 ·|Change quantification setting ·
预览百分位须介于 0 与 100 且低值小于高值。|Preview percentiles must be between 0 and 100, with the low value below the high value.
请输入六位 HEX 颜色代码，例如 #2A6FBB。|Enter a six-digit HEX color code, such as #2A6FBB.
键盘移动 ROI|Move ROI with keyboard
GelGenie 就绪|GelGenie ready
缺少模型权重|Model weights missing
组标题字体|Group title font
蛋白标签字体|Protein label font
分子量字体|Molecular weight font
名称|Name
每列标记|Column markers
删除处理条件|Delete treatment
标记间距调整 (px)|Column marker spacing (px)
0 保持泳道位置，正值拉开，负值收紧|0 keeps lane positions. Positive values spread the markers out. Negative values bring them closer.
名称字体|Name font
标记字体|Marker font
上移 {0}|Move {0} up
↑ 上移|↑ Move up
下移 {0}|Move {0} down
↓ 下移|↓ Move down
蛋白标签|Protein label
分子量 (kDa)|Molecular weight (kDa)
更多条带设置|More strip settings
与上一行间距 (px)|Gap above this strip (px)
留空沿用组图间距。此排为首排时不应用。|Leave blank to use the figure gap. This setting applies after the first strip.
上方分隔线|Divider above
裁剪坐标（原图像素）|Crop coordinates (original image pixels)
左|Left
上|Top
宽|Width
高|Height
字体|Font
字号 (px)|Font size (px)
加粗|Bold
斜体|Italic
留空使用默认字号|Leave blank for default font size
请至少勾选一条蛋白条带。|Show at least one protein strip.
请先在原工作台框选 AI 区域或绘制条带，再点击「同步工作台」。|Draw an AI region or bands in the workbench, then select Sync with workbench.
正在生成排版预览…|Rendering the layout preview…
无法读取原图。请保持原工作台打开，再点击「同步工作台」。|Could not load the original image. Keep the workbench open and select Sync with workbench again.
{0} 条裁剪区域|{0} cropped strips
部分条带超出边框|Some bands extend beyond their frame
部分泳道位于统一边框外|Some lanes are outside the shared frame
组标题与泳道数不匹配，暂未绘制组标题|Group titles were skipped because their lane counts do not match
表头列数与首排记录不同，已等距放置|Headers are evenly spaced because their count differs from the first strip
处理条件标记数超过表头列数|There are more treatment markers than header columns
条带边框 · {0} 个已选|Strip borders · {0} selected
条带边框 ·|Strip border ·
多种粗细|Mixed thicknesses
条带旋转与缩放 ·|Strip rotation and scale ·
拖动图像调整裁剪，方向键微调 1 px，Shift + 方向键微调 10 px。|Drag the image to adjust the crop. Use arrow keys for 1 px or Shift + arrow keys for 10 px.
拖动左边或右边，统一调整所有条带框的宽度。|Drag the left or right edge to resize all strip frames together.
已选 {0} 个条带框，拖动任一选中框的上边或下边可调整高度。|{0} strip frames selected. Drag the top or bottom edge of any selected frame to resize their height.
正在生成可编辑的 PowerPoint 对象…|Generating editable PowerPoint objects…
无法生成条带图片。|Could not generate the strip image.
生成 PowerPoint 失败。|PowerPoint export failed.
已复制可编辑对象，可在目标 PowerPoint 幻灯片中按 Ctrl+V。|Editable objects copied. Press Ctrl+V in the destination PowerPoint slide.
已生成可编辑的 PowerPoint 文件。|Editable PowerPoint file generated.
PNG 生成失败。|PNG export failed.
已复制整张组图（PNG）。|The full figure was copied as PNG.
浏览器无法写入图片剪贴板。可点击「导出 PNG」保存组图。|The browser could not copy the image. Select Export PNG to save the figure.
请从工作台的「条带排版」按钮打开此窗口。|Open this window using Blot layout in the workbench.
组 {0}|Group {0}
模拟示例 · synthetic_demo.tif|Synthetic example · synthetic_demo.tif
纳入统计|Included
手动指定|Manually assigned
按泳道顺序|By lane position
按样品 ID|By sample ID
同泳道|Same lane
组间差异|Between-group difference
因素 A|Factor A
因素 B|Factor B
Holm（区间为 Bonferroni 同时置信区间）|Holm (Bonferroni simultaneous confidence intervals)
请选择支持的统计方法。|Select a supported statistical test.
至少需要两个组别，且每个参与组至少需要两个独立生物学重复。|At least two groups are required, with at least two independent biological replicates in each group.
归一化数据中含有非有限数值。|The normalized data contain non-finite values.
所有组的组内方差为零，无法估计误差项。|All groups have zero within-group variance, so the error term cannot be estimated.
Welch t 检验需要恰好两组。请用实验组和对照组筛选，或选择方差分析。|Welch’s t-test requires exactly two groups. Filter by control and experimental group, or choose ANOVA.
部分组少于 3 个独立重复，无法进行组内正态性筛查。|Some groups have fewer than three independent replicates. Within-group normality could not be checked.
Shapiro–Wilk 筛查提示偏离正态：{0}|The Shapiro–Wilk check indicates a departure from normality: {0}
Levene 筛查提示方差可能不齐，请核对 ANOVA 假设。|Levene’s check suggests unequal variances. Review the ANOVA assumptions.
请为每个参与组填写两个因素的水平。|Enter both factor levels for each group in the analysis.
双因素 ANOVA 需要完整的因素组合，每个组合对应一个组，且两个因素各至少有两个水平。|Two-way ANOVA requires a group for every factor combination and at least two levels per factor.
模型的残差方差接近零，无法进行双因素检验。|Residual variance is near zero, so the two-way test cannot run.
ROI 坐标需要是整数像素。|ROI coordinates must be whole pixels.
ROI 超出图像边界。|The ROI extends beyond the image boundary.
泳道 ID 必须非空且唯一。|Lane IDs must be unique and nonempty.
条带 ID 必须唯一并关联现有泳道。|Band IDs must be unique and linked to an existing lane.
{0} 超出父泳道。|{0} extends beyond its parent lane.
背景半径应为 1–150 像素。|The background radius must be 1–150 pixels.
{0} 周围没有可用背景像素。|There are no usable background pixels around {0}.
请先确认 ROI。|Confirm the ROIs first.
强度上限须覆盖所有原始像素，且不能超出图像位深。|The intensity ceiling must cover all original pixels and stay within the image bit depth.
背景校正策略无效。|Invalid background correction strategy.
{0} 的有效 AI Mask 为空，请减小收缩量或检查矩形位置。|The effective AI mask for {0} is empty. Reduce the contraction or check the rectangle placement.
ROI 定量方式无效。|Invalid ROI quantification method.
尚无已定量的蛋白标注。请在左侧填写对应排的蛋白名。|No quantified bands have protein annotations. Enter the protein name for the corresponding row.
没有已定量的「{0}」条带。请先在条带上填写蛋白名，或将目标设为自动。|No quantified bands are labeled {0}. Name the bands or set the target to Auto.
没有已定量的「{0}」条带。请核对左侧标注，或将内参设为自动。|No quantified bands are labeled {0}. Check the annotations or set the reference to Auto.
目前只识别到一个已标注蛋白。请标注另一排目标或内参条带。|Only one protein is annotated. Label another row as the target or reference.
请在左侧从已标注蛋白中选择内参。|Choose a reference from the annotated proteins.
请在表达图中从已标注蛋白中选择内参。|Choose a reference from the annotated proteins in the expression plot settings.
目前只标注了内参「{0}」。请填写目标条带所在排的蛋白名。|Only the reference {0} is annotated. Enter the protein name for the target row.
当前目标蛋白和内参指向同一蛋白，请在左侧调整。|The target and reference are the same protein. Choose a different protein for one of them.
实验组与对照组必须不同。|Control and experimental groups must differ.
还没有可用于表达图的定量记录。请先完成条带定量。|There are no measurements for an expression plot yet. Quantify the bands first.
请在泳道或条带中填写生物学重复 ID。|Enter a biological replicate ID for the lane or band.
请在泳道或条带中填写组别。|Assign a group to the lane or band.
请在泳道或条带中填写生物学重复 ID、组别。|Enter a biological replicate ID and group for the lane or band.
组别「{0}」不在所选的对照／实验组中。|Group {0} is outside the selected control and experimental groups.
其他图像中有多条同样本的内参，请核对重复 ID 和内参标注。|Multiple reference bands match this sample in other images. Check replicate IDs and reference labels.
内参图的同一泳道有多条内参，请核对或明确指定实际样品 ID。|The matching reference lane has multiple reference bands. Check the annotations or specify the actual sample IDs.
内参图的同一泳道缺少使用自动编号的内参。|The matching reference lane does not have an automatically numbered reference band.
有多张泳道兼容的内参图，请标注实际样品 ID 以唯一配对。|Multiple reference images have compatible lanes. Enter actual sample IDs to pair them uniquely.
目标图和内参图的泳道数不同，无法按自动编号配对。|Target and reference images have different lane counts and cannot be paired by automatic ID.
两图第 {0} 条泳道的组别不一致，无法按自动编号配对。|The groups for lane {0} differ between images, preventing automatic ID pairing.
两图第 {0} 条泳道的显式样品 ID 不一致，无法按自动编号配对。|The explicit sample IDs for lane {0} differ between images, preventing automatic ID pairing.
其他图像的同一泳道没有采用自动编号的内参，请检查漏检或补充相同的显式样品 ID。|The equivalent lane in other images lacks an automatically numbered reference. Check for missed bands or enter matching explicit sample IDs.
同泳道有多个「{0}」，请手动指定内参。|Multiple {0} bands are in the same lane. Assign the reference manually.
未找到可按自动编号配对的跨图像内参，请核对泳道及配对设置。|No cross-image reference could be paired by automatic ID. Check the lanes and pairing settings.
未找到同泳道或其他图像中具有相同重复 ID 与组别的「{0}」。|No {0} band matches the lane or has the same replicate ID and group in another image.
同泳道未找到「{0}」。分开成像时，可在核对样本后启用跨图像配对。|No {0} band in the same lane. For separate images, verify the samples before enabling cross-image pairing.
目标与内参的样本或组别不一致。|The target and reference have different samples or groups.
内参校正积分必须大于零。|The corrected reference integral must be above zero.
同一生物学重复出现在多个组，已排除。|Excluded because the same biological replicate appears in multiple groups.
{0}：同一生物学重复出现在多个组，已排除。|{0}: excluded because the same biological replicate appears in multiple groups.
{0}（目标）：{1} 个像素达到数字端点 {2} （{3}%），请核对原始曝光。|{0} (target): {1} pixels reached the digital limit {2} ({3}%). Check the original exposure.
{0}（内参）：{1} 个像素达到数字端点 {2} （{3}%），请核对原始曝光。|{0} (reference): {1} pixels reached the digital limit {2} ({3}%). Check the original exposure.
{0} ↔ {1}：按泳道自动编号配对，要求两图的样品上样顺序一致。|{0} ↔ {1}: paired by automatic lane ID. The loading order must match in both images.
目标 {0} · 内参 {1}|Target {0} · Reference {1}
所选对照组缺少有效重复或均值非正，当前保留目标／内参比值。|The control group lacks valid replicates or has a nonpositive mean. The target/reference ratio is shown.
缺少官方 GelGenie 权重。请运行 install_model.py，或使用手动标注。|The official GelGenie weights are missing. Run install_model.py or annotate manually.
GelGenie 权重校验失败。|GelGenie weight verification failed.
GelGenie 输出尺寸或类别异常。|Unexpected GelGenie output dimensions or classes.
PowerPoint 未能写入剪贴板。可下载 PPTX 后在 PowerPoint 中复制对象。|PowerPoint could not write to the clipboard. Download the PPTX and copy the objects from PowerPoint.
Studio 无法连接当前 Windows 登录会话中的桌面版 PowerPoint。请通过 Studio 启动脚本打开网页版。|Studio could not connect to desktop PowerPoint in this Windows session. Open the web version using the Studio launcher script.
PowerPoint 在生成对象时失败。请检查 PowerPoint 是否有待处理的弹窗。|PowerPoint could not create the objects. Check for pending PowerPoint prompts.
此功能需要 Windows 桌面版 PowerPoint。|This feature requires desktop PowerPoint on Windows.
排版对象数量超出 PowerPoint 导出范围。|The layout has too many objects for PowerPoint export.
排版尺寸无效。|Invalid layout dimensions.
排版对象类型无效。|Invalid layout object type.
条带图片编号无效。|Invalid strip image number.
条带图片过大。|The strip image is too large.
Studio 无法访问 Windows 桌面或完成 PowerPoint 导出。请通过 Studio 启动脚本打开网页版。|Studio could not access the Windows desktop or complete PowerPoint export. Open the web version using the Studio launcher script.
资产 ID 无效。|Invalid asset ID.
找不到项目图像或 Mask。请重新打开项目。|The project image or mask is missing. Reopen the project.
部分蛋白缺少有效对照，合图统一使用目标／内参比值。|Some proteins lack a valid control. The combined plot uses target/reference ratios throughout.
需要在本地工作台中发起此操作。|Start this operation from the local workbench.
PowerPoint 操作无效。|Invalid PowerPoint operation.
连接本机 Prism 需要在 Windows 上运行 Studio。|Run Studio on Windows to connect to a local Prism installation.
请选择 Prism 的 .pzfx 项目文件。|Select a Prism .pzfx project file.
请先选择 Prism 安装目录。|Select the Prism installation folder first.
请先修正定量错误。|Correct the quantification errors first.
选定的目标蛋白不存在。|The selected target protein could not be found.
每层预览最多支持 32 个 Mask。|Each preview layer supports up to 32 masks.
Mask 调整参数无效。|Invalid mask adjustment parameters.
请先框选 AI 检测区域。|Draw an AI detection region first.
最小面积需为 10–1000 的整数。|The minimum area must be a whole number between 10 and 1000.
检测方式无效。|Invalid detection method.
GelGenie 暂不可用，本次使用原图强度候选。|GelGenie is unavailable. Detection used image intensity candidates.
框内未找到符合面积条件的候选。请检查极性并留出上下背景，也可手动补框。|No candidates in the region met the area threshold. Check polarity, leave background above and below, or draw bands manually.
不支持此导出格式。|This export format is not supported.
项目档案超出大小限制。|The project file exceeds the size limit.
不支持此项目版本。|This project version is not supported.
Mask 尺寸或数据类型与图像不符。|The mask dimensions or data type do not match the image.
请选择单页 TIFF。|Select a single-page TIFF.
图像超过 2400 万像素，请先导出需要分析的单张膜。|The image exceeds 24 million pixels. Export the individual membrane first.
TIFF 需要灰度或 RGB 像素。|TIFF images must use grayscale or RGB pixels.
请先将 TIFF 导出为标准方向，避免坐标歧义。|Export the TIFF in standard orientation to avoid ambiguous coordinates.
请选择单张 TIFF、PNG 或 JPEG。|Select a single TIFF, PNG, or JPEG.
图像超过 2400 万像素。|The image exceeds 24 million pixels.
不支持此图像的通道排列。|This image channel layout is not supported.
需要 8 或 16 位容器中的无符号强度。|Unsigned intensity values in an 8-bit or 16-bit container are required.
没有所选定量通道。|The selected quantification channel is unavailable.
请选择亮条带或暗条带。|Choose bright or dark bands.
背景算法无效。|Invalid background algorithm.
显示百分位必须递增。|The display percentiles must be in ascending order.
Windows 桌面未确认 PowerPoint 导出完成，请检查 PowerPoint 是否有待处理的弹窗。|Windows did not confirm PowerPoint export completion. Check for any PowerPoint prompts.
Windows 桌面未确认操作完成，请检查 Prism 是否有待处理的弹窗。|Windows did not confirm completion. Check for any Prism prompts.
Prism 没有生成可打开的项目。请检查 Prism 弹窗或尝试普通数据表。|Prism did not create an openable project. Check for a prompt or try a standard data table.
不支持这项桌面操作。|This desktop operation is not supported.
无法连接到当前 Windows 桌面。|Could not connect to the current Windows desktop.
无法打开 Windows 文件夹选择器，请直接填写 Prism 安装目录。|Could not open the Windows folder picker. Enter the Prism installation folder directly.
请选择本机磁盘上的 Prism 安装目录。|Select the Prism installation folder on a local drive.
找不到这个目录，请重新选择 Prism 安装目录。|The folder could not be found. Select the Prism installation folder again.
此目录中没有找到 GraphPad Prism 主程序。请选择包含 Prism.exe 或 Prism10_CN.exe 的目录。|The GraphPad Prism executable was not found here. Choose the folder containing Prism.exe or Prism10_CN.exe.
当前没有可以发送到 Prism 的数据。|There are no data to send to Prism.
Prism 模板超过 32 MB。|The Prism template exceeds 32 MB.
请选择直接从 Prism 另存为 .pzfx 的项目。|Select a project saved as .pzfx directly from Prism.
Prism 模板无法读取。请在 Prism 中另存为 .pzfx。|Could not read the Prism template. Save the project as .pzfx in Prism.
模板必须是包含一张数据表及其关联图表的 Prism .pzfx 项目。|Use a Prism .pzfx template with one data table and its associated graphs.
模板的数据表类型不匹配。单蛋白使用 Column，多蛋白使用重复值 Grouped。|The template table type does not match. Use Column for one protein or Grouped with replicates for multiple proteins.
模板的组数或每组重复子列数与当前数据不一致。|The template group count or replicate subcolumn count does not match the current data.
项目已生成，但 Prism 窗口未保持打开。请查看 Prism 的启动提示。|The project was generated, but Prism did not stay open. Check its startup prompts.
没有含生物学重复 ID 的有效归一化结果。|No valid normalized results with biological replicate IDs were found.
已导入 {0}。自动选择{1}，可在右侧调整。|Imported {0}. Automatically selected {1}. You can change the polarity in the right panel.
修改 {0}|Edit {0}
调整 {0} 的样品数|Change sample count for {0}
修改定量参数 · {0}|Change quantification setting · {0}
新建 {0} 个泳道|Create {0} lanes
新建 {0} 个条带|Create {0} bands
单排条带补检并自动定量|Intensity detection and automatic quantification
单排自动识别并自动定量|Single-row detection and automatic quantification
GelGenie 区域识别并自动定量|GelGenie region detection and automatic quantification
GelGenie 推理失败，可继续手动标注。{0}|GelGenie inference failed. You can continue with manual annotation. {0}`;

export const english = Object.fromEntries(entries.split("\n").map(line => {
    const divider = line.indexOf("|");
    return [line.slice(0, divider), line.slice(divider+1)];
}));
