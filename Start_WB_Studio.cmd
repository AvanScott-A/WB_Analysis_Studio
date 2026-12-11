@echo off
setlocal
cd /d "%~dp0"
set "STUDIO_PY=.venv\Scripts\python.exe"
if not exist "%STUDIO_PY%" (
  py -3.13 -m venv .venv
  if errorlevel 1 goto failed
)
"%STUDIO_PY%" -c "import flask,numpy,scipy,skimage,PIL,tifffile,imagecodecs,onnxruntime,matplotlib" >nul 2>nul
if errorlevel 1 (
  "%STUDIO_PY%" -m pip install -r requirements.txt
  if errorlevel 1 goto failed
)
if not exist "models\unet_dec_21_epoch_579.onnx" (
  "%STUDIO_PY%" install_model.py
  if errorlevel 1 goto failed
)
"%STUDIO_PY%" -B app.py --open %*
if errorlevel 1 goto failed
exit /b 0

:failed
echo Unable to launch WB Analysis Studio. Check Python 3.13 x64, the model download, and port 8823.
pause
exit /b 1
