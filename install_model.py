"""Download and verify the official ONNX asset. No image data is transmitted."""
import hashlib
import urllib.request
from pathlib import Path
from shutil import copyfileobj
from time import sleep

from gelgenie import MODEL, MODEL_SHA

URL = ("https://huggingface.co/mattaq/GelGenie-Universal-Dec-2023/resolve/main/"
       "onnx_checkpoints/unet_dec_21_epoch_579.onnx")

if __name__ == "__main__":
    MODEL.parent.mkdir(exist_ok=True)
    partial = Path(str(MODEL) + ".download")
    for attempt in range(3):
        try:
            with urllib.request.urlopen(URL, timeout=45) as response, partial.open("wb") as file:
                copyfileobj(response, file)
            with partial.open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != MODEL_SHA:
                    raise ValueError("模型 SHA-256 不一致")
            partial.replace(MODEL)
            print(MODEL)
            break
        except (OSError, ValueError) as error:
            partial.unlink(missing_ok=True)
            if attempt == 2:
                raise
            print(error)
            sleep(2)
