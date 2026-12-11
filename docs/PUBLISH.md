# GitHub 发布与更新

## 首次推送

在 GitHub 建立空仓库，可使用 `WB-Analysis-Studio` 作为仓库名。可见性按实际发布计划设置。建议先用私有仓库检查内容，并在公开源码前确定项目自有代码的授权方式。附带的 Apache 2.0 许可证适用于 GelGenie。

在此仓库根目录执行，先将 `OWNER/WB-Analysis-Studio` 替换为实际仓库地址。

```powershell
git remote add origin https://github.com/OWNER/WB-Analysis-Studio.git
git push -u origin main
git push origin V0.1
```

在 GitHub 仓库的 **Releases** 中选择 **Draft a new release**，选择现有标签 `V0.1`，标题填写 `V0.1`。将 [V0.1 发布说明](RELEASE_V0.1.md) 用作正文，上传 `release/V0.1/` 下的 EXE 和 `SHA256SUMS.txt`，检查后发布。[GitHub Releases 文档](https://docs.github.com/en/repositories/releasing-projects-on-github/about-releases)

本地 `release/`、虚拟环境及模型权重由 Git 忽略。克隆者可用 `install_model.py` 下载模型，Windows 使用者可从 Releases 下载包含模型的 EXE。

## 发布后续版本

在此目录维护拟发布的源码，验证后提交。为新提交创建新的版本标签，将对应 EXE 和校验文件放到 `release/` 下新的版本目录，推送 `main` 和新标签，然后发布新的 GitHub Release。

轻量 EXE 使用 `packaging/build_exe.py` 构建。需先准备 Windows x64 Python 便携运行目录和 WebView2 SDK NuGet 包。运行目录应包含 `python.exe` 和已安装的 `requirements.txt` 依赖。使用嵌入版 Python 时，`python313._pth` 需要包含 `Lib/site-packages` 和 `../studio`。在打包前运行 `install_model.py`，将模型放到 `models/`，并确保输出位于对应版本的 `release/` 目录。

```powershell
.\.venv\Scripts\python.exe packaging/build_exe.py `
  --runtime 'C:\path\to\runtime' `
  --webview-sdk 'C:\path\to\Microsoft.Web.WebView2.nupkg' `
  --output 'release\V0.2\WB_Analysis_Studio_V0.2_Windows_x64.exe'
```
