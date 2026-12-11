# WB Analysis Studio V0.2

- 支持中英文切换，默认显示中文。
- 支持同图多排蛋白标注和逐排条带编号。导入图像可共享样品分组，表达图可自动选择常见内参。
- 同排 Band 框按中位面积统一长宽，并按原图局部灰度信号居中。AI 区域内可手动补画漏检条带，缺少泳道时自动补建。灰度定位服务不可用时，保留补画的条带框并继续定量。
- 改善条带组图排版和 PowerPoint 导出。

Windows 10/11 x64 轻量免安装版包含 Python 运行环境和 GelGenie 模型，使用系统 WebView2 Runtime 在独立窗口中打开。EXE 尚未签名。

下载 `WB_Analysis_Studio_V0.2_Windows_x64.exe` 和 `SHA256SUMS.txt`。可用 PowerShell 的 `Get-FileHash -Algorithm SHA256 .\WB_Analysis_Studio_V0.2_Windows_x64.exe` 验证文件。
