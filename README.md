# WB Analysis Studio

WB Analysis Studio 是一款在 Windows 本机运行的 Western blot 图像分析工作台。它把条带识别、手动校正、灰度定量、目标蛋白与内参归一化、表达作图和条带排版放在同一个项目中。图像处理和推理在本机完成。界面默认使用简体中文，可切换英文。

开发者 **Avan Scott** · [V0.2 发布说明](docs/RELEASE_V0.2.md) · [详细使用手册](README_CN.md)

## 主要功能

| 功能 | 用途 |
| --- | --- |
| 条带识别与补框 | 在选定区域内用 GelGenie 和原图强度定位条带。同排 Band 框按面积居中的尺寸统一长宽，并按局部灰度信号居中。可手动补漏、移动和调整框，或用 AI Mask 定量。 |
| 灰度定量 | 支持单页 8/16 位灰度或 RGB TIFF、PNG 和 JPEG。可设置信号极性、定量通道和背景校正，查看原始积分、校正积分、计入像素和饱和像素提示。 |
| 归一化与表达图 | 按泳道关联样品和组别，预览目标条带与内参的配对。可画单个蛋白或多个蛋白的分组图，切换误差棒和统计方法。 |
| 条带排版 | 将各排条带从原图裁剪并对齐，可调整裁剪、标签、分子量和处理条件。支持导出 PNG，或在 Windows 桌面 PowerPoint 中编辑组图对象。 |
| 文件与项目 | 保存为 `.wbproj`，导出定量 CSV、Excel 及表达图 SVG、PNG 或 PDF。可复制作图数据，或联动本机安装的 GraphPad Prism。 |

## 安装与启动

### Windows 单文件版

V0.2 的 Windows 10/11 x64 免安装版文件名为 `WB_Analysis_Studio_V0.2_Windows_x64.exe`，配套校验文件为 `SHA256SUMS.txt`。从项目的 **Releases** 页面获取发布文件后，双击 EXE 即可打开 Studio 独立窗口。EXE 内含 Python 和 GelGenie 模型，使用系统安装的 WebView2 Runtime。EXE 尚未签名，启用 Windows 11 智能应用控制的电脑可能阻止启动。[Microsoft Edge WebView2 下载](https://developer.microsoft.com/microsoft-edge/webview2/)

在下载目录运行以下命令，将输出与校验文件中的 SHA-256 值比较。

```powershell
Get-FileHash -Algorithm SHA256 .\WB_Analysis_Studio_V0.2_Windows_x64.exe
```

### 从源码运行

安装 64 位 Python 3.13 后，在仓库根目录双击 `Start_WB_Studio.cmd`，或执行以下命令。安装脚本会下载 GelGenie 模型并校验 SHA-256。

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe install_model.py
.\.venv\Scripts\python.exe -B app.py --open
```

源码版默认在浏览器打开本机地址 `http://127.0.0.1:8823/`。使用时保留启动窗口。端口冲突时，可在启动命令末尾加 `--port 0`。

## 快速上手

1. **导入原图。** 可先打开内置演示图熟悉界面。导入实验图后，检查定量通道和亮／暗条带极性。
2. **每次框选一排。** 选「框选 AI 区域」，圈住同一蛋白、同一分子量的一排条带及少量周围背景。松手自动识别并定量。一张图有多排时，逐排框选并设置蛋白名。
3. **逐条复核。** 在「手动画条带」中选「画条带／补漏」，在漏检位置拖一个小框。Studio 会尝试按局部灰度居中、沿用同排长宽，并按需创建泳道。定位不成功时保留拖选位置，可继续微调。默认以矩形计量，使用 Mask 时可复核实际计入的像素范围。
4. **设置样品与内参。** 在左侧录入各排蛋白名和样品分组。在「表达图」确认目标蛋白与内参，并展开「逐泳道配对预览」。跨图像上样顺序不同时，请填写真实样品 ID，避免按位置配错。
5. **保存与导出。** 保存 `.wbproj` 以保留编辑内容。可从定量表导出 CSV 或 Excel，从表达图导出图片或复制数据，也可打开「条带排版」制作组图。Prism 和 PowerPoint 联动需要本机安装对应的桌面程序。

默认全局背景校正使用 **50 px 半径的 Rolling Ball**。归一化使用目标条带与配对内参各自的「所用校正积分」。表达图默认采用适用于两个独立组的 **Welch 未配对 t 检验**，也可按实验设计选择单因素或双因素 ANOVA。AI 结果需要复核，尤其是弱信号、粘连、背景不均或提示潜在饱和的条带。公式、输出字段与进阶操作见[详细使用手册](README_CN.md)。

## 参考与致谢

- **GelGenie** 提供 Universal 条带分割模型。Studio 通过 ONNX Runtime 在本机 CPU 上运行该模型。Aquilina 等人的论文发表于 *Nature Communications* 16, 4087（2025）。[论文与 DOI](https://doi.org/10.1038/s41467-025-59189-0) · [上游仓库](https://github.com/mattaq31/GelGenie) · [官方模型](https://huggingface.co/mattaq/GelGenie-Universal-Dec-2023) · [GelGenie Apache 2.0 许可证](vendor/GelGenie/LICENSE)
- **ImageJ/Fiji 与 scikit-image** 提供背景扣除的工作流参考和算法实现。Studio 的 Rolling Ball 由 scikit-image 实现。[ImageJ 背景扣除文档](https://imagej.net/ij/docs/guide/146-29.html) · [scikit-image Rolling Ball 文档](https://scikit-image.org/docs/stable/auto_examples/segmentation/plot_rolling_ball.html)
- **Bizard** 提供展示独立重复数据点的可视化参考。[Beeswarm Plot 示例](https://openbiox.github.io/Bizard/Distribution/Beeswarm.html)

完整 Python 依赖见 [requirements.txt](requirements.txt)，打包与发布步骤见[维护说明](docs/PUBLISH.md)。

## 许可证

WB Analysis Studio 原创代码采用 [Apache License 2.0](LICENSE)。第三方组件保留各自的许可条款和版权声明，详见 [NOTICE](NOTICE)。
