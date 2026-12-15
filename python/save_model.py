import importlib.util
import os
import sys

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import torch
from PIL import Image  # noqa: F401
from transformers import AutoProcessor, Qwen2VLForConditionalGeneration

MODEL_ID = os.environ.get("QWEN_MODEL_ID", "Qwen/Qwen2-VL-2B-Instruct").strip() or "Qwen/Qwen2-VL-2B-Instruct"
LOCAL_MODEL_DIR = os.environ.get(
    "QWEN_LOCAL_MODEL_DIR",
    os.path.join(os.getcwd(), "models", "Qwen2-VL-2B-Instruct"),
).strip()


def has_complete_saved_model(model_dir: str) -> bool:
    if not os.path.isdir(model_dir):
        return False
    if not os.path.isfile(os.path.join(model_dir, "config.json")):
        return False
    weight_files = (
        "model.safetensors",
        "model.safetensors.index.json",
        "pytorch_model.bin",
        "pytorch_model.bin.index.json",
    )
    return any(os.path.isfile(os.path.join(model_dir, wf)) for wf in weight_files)


def load_pretrained_model(source: str, dtype, local_only: bool):
    kwargs = {"local_files_only": local_only}
    if importlib.util.find_spec("accelerate") is not None:
        kwargs["low_cpu_mem_usage"] = True
    try:
        return Qwen2VLForConditionalGeneration.from_pretrained(source, torch_dtype=dtype, **kwargs)
    except TypeError:
        return Qwen2VLForConditionalGeneration.from_pretrained(source, dtype=dtype, **kwargs)


def select_device_and_dtype():
    if torch.cuda.is_available():
        return "cuda", torch.float16
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return "mps", torch.float16
    try:
        a = torch.ones((2, 2), dtype=torch.bfloat16)
        _ = a @ a
        return "cpu", torch.bfloat16
    except Exception:
        return "cpu", torch.float32


def main():
    device, dtype = select_device_and_dtype()

    if has_complete_saved_model(LOCAL_MODEL_DIR):
        print(f"Model already saved at {LOCAL_MODEL_DIR}")
        return

    os.makedirs(LOCAL_MODEL_DIR, exist_ok=True)
    print(f"Downloading {MODEL_ID} ({dtype}) and saving locally to {LOCAL_MODEL_DIR}...", flush=True)
    model = load_pretrained_model(MODEL_ID, dtype, local_only=False)
    processor = AutoProcessor.from_pretrained(
        MODEL_ID,
        min_pixels=(256 * 28 * 28) if device != "cpu" else (128 * 28 * 28),
        max_pixels=(1024 * 28 * 28) if device != "cpu" else (320 * 28 * 28),
    )
    model.save_pretrained(LOCAL_MODEL_DIR)
    processor.save_pretrained(LOCAL_MODEL_DIR)
    print(f"Saved model and processor to {LOCAL_MODEL_DIR}. Future runs will load offline.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Failed to save model: {exc}", file=sys.stderr)
        sys.exit(1)
