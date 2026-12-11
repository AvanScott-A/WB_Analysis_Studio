# WB Analysis Studio

WB Analysis Studio 是一款在本机运行的 Windows Western blot 工作台，支持框选区域内的 AI 条带识别、手动校正、灰度定量、目标蛋白与内参配对、表达图和条带组图排版。开发署名为 **Avan Scott**。

## Windows 下载

在 GitHub 项目的 **Releases** 中选择 **V0.2**，下载 `WB_Analysis_Studio_V0.2_Windows_x64.exe`。这是 Windows 10/11 x64 轻量免安装版，包含 Python 运行环境和 GelGenie 模型，使用系统的 [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) 在独立窗口中运行。EXE 未做 Authenticode 签名，启用智能应用控制的系统可能阻止启动。

## 从源码运行

安装 64 位 Python 3.13，在仓库根目录运行以下命令。`install_model.py` 下载公开的 GelGenie 模型并校验 SHA-256。也可以双击 `Start_WB_Studio.cmd` 按相同步骤启动。

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe install_model.py
.\.venv\Scripts\python.exe -B app.py --open
```

使用说明与第三方来源见[中文手册](README_CN.md)。版本更新与发布流程见[维护说明](docs/PUBLISH.md)，本次更新见 [V0.2 发布说明](docs/RELEASE_V0.2.md)。
