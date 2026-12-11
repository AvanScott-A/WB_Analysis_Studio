# WB Analysis Studio V0.1

首个 GitHub 发布版本。开发署名为 **Avan Scott**。

- 在框选区域内自动识别条带，支持手动补框、批量调整和 AI Mask 定量。
- 支持样品分组、目标蛋白与内参配对预览、表达图及定量表格导出。
- 支持条带组图排版、PNG 导出，以及与 Prism 和 PowerPoint 的工作流集成。软件联动需要本机安装对应程序。
- Windows x64 轻量免安装版内含 Python 和 GelGenie 模型，使用系统 WebView2 Runtime，在独立窗口中打开。

发布资产为 `WB_Analysis_Studio_V0.1_Windows_x64.exe` 和 `SHA256SUMS.txt`。在 PowerShell 中使用 `Get-FileHash -Algorithm SHA256 .\WB_Analysis_Studio_V0.1_Windows_x64.exe` 校验下载文件。EXE 未做 Authenticode 签名，Windows 11 智能应用控制可能阻止运行。
