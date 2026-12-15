import base64
import gc
import importlib.util
import io
import json
import os
import sys

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import torch
from PIL import Image
from transformers import AutoProcessor, Qwen2VLForConditionalGeneration

MODEL_ID = os.environ.get("QWEN_MODEL_ID", "Qwen/Qwen2-VL-2B-Instruct").strip() or "Qwen/Qwen2-VL-2B-Instruct"
LOCAL_MODEL_DIR = os.environ.get(
    "QWEN_LOCAL_MODEL_DIR",
    os.path.join(os.getcwd(), "models", "Qwen2-VL-2B-Instruct"),
).strip()
CATEGORIES = [
    "Food", "Groceries", "Shopping", "Travel", "Transport", "Utilities",
    "Rent", "Entertainment", "Health", "Education", "Subscription", "Other",
]

_model = None
_processor = None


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


_device, _dtype = select_device_and_dtype()

if _device == "cpu":
    cpu_count = os.cpu_count() or 4
    target_threads = min(8, max(2, cpu_count // 2)) if cpu_count >= 4 else cpu_count
    try:
        torch.set_num_threads(target_threads)
    except Exception:
        pass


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


def _load_processor_from(source: str, min_pixels: int, max_pixels: int, local_only: bool):
    try:
        return AutoProcessor.from_pretrained(
            source,
            min_pixels=min_pixels,
            max_pixels=max_pixels,
            local_files_only=local_only,
        )
    except Exception:
        return AutoProcessor.from_pretrained(
            source,
            min_pixels=min_pixels,
            max_pixels=max_pixels,
            local_files_only=local_only,
            use_fast=False,
        )


def _from_pretrained_model(source: str, local_only: bool):
    has_accelerate = importlib.util.find_spec("accelerate") is not None
    kwargs = {"local_files_only": local_only}
    if has_accelerate:
        kwargs["low_cpu_mem_usage"] = True
    else:
        print(
            "[qwen_worker] Tip: install `accelerate` (`pip install accelerate`) to halve RAM during model loading.",
            file=sys.stderr,
            flush=True,
        )
    try:
        return Qwen2VLForConditionalGeneration.from_pretrained(source, torch_dtype=_dtype, **kwargs)
    except TypeError:
        return Qwen2VLForConditionalGeneration.from_pretrained(source, dtype=_dtype, **kwargs)


def load_model(only_if_cached: bool = False):
    global _model, _processor
    if _model is not None and _processor is not None:
        return _model, _processor

    has_saved = has_complete_saved_model(LOCAL_MODEL_DIR)
    min_pixels = (256 * 28 * 28) if _device != "cpu" else (128 * 28 * 28)
    max_pixels = (1024 * 28 * 28) if _device != "cpu" else (320 * 28 * 28)

    print(f"[qwen_worker] Using device: {_device} ({_dtype})", file=sys.stderr, flush=True)

    # 1. Load processor FIRST (<10 MB) so a missing processor/tokenizer file never causes weights to load twice.
    if _processor is None:
        if has_saved:
            try:
                _processor = _load_processor_from(LOCAL_MODEL_DIR, min_pixels, max_pixels, local_only=True)
            except Exception as exc:
                print(f"[qwen_worker] Saved processor unavailable ({exc}); checking HF cache...", file=sys.stderr, flush=True)

        if _processor is None:
            try:
                _processor = _load_processor_from(MODEL_ID, min_pixels, max_pixels, local_only=True)
            except Exception as exc:
                if only_if_cached:
                    return None, None
                print(f"[qwen_worker] Downloading processor files ({exc})...", file=sys.stderr, flush=True)
                _processor = _load_processor_from(MODEL_ID, min_pixels, max_pixels, local_only=False)

    # 2. Load model weights ONCE.
    if _model is None:
        if has_saved:
            print(f"[qwen_worker] Loading saved model from {LOCAL_MODEL_DIR}...", file=sys.stderr, flush=True)
            try:
                _model = _from_pretrained_model(LOCAL_MODEL_DIR, local_only=True)
            except Exception as exc:
                _model = None
                gc.collect()
                print(f"[qwen_worker] Saved weights failed ({exc}); checking HF cache...", file=sys.stderr, flush=True)

        if _model is None:
            print(f"[qwen_worker] Loading cached {MODEL_ID} offline...", file=sys.stderr, flush=True)
            try:
                _model = _from_pretrained_model(MODEL_ID, local_only=True)
            except Exception as exc:
                _model = None
                gc.collect()
                if only_if_cached:
                    return None, None
                print(f"[qwen_worker] Cached weights incomplete ({exc}); downloading {MODEL_ID} once...", file=sys.stderr, flush=True)
                _model = _from_pretrained_model(MODEL_ID, local_only=False)

        if _device != "cpu":
            _model = _model.to(_device)
        _model = _model.eval()
        gc.collect()
        print("[qwen_worker] Model loaded.", file=sys.stderr, flush=True)

    return _model, _processor


def prepare_image(image: Image.Image) -> Image.Image:
    if _device == "cpu" and max(image.size) > 896:
        copy = image.copy()
        copy.thumbnail((896, 896), Image.Resampling.LANCZOS)
        return copy
    return image


def run_vlm(image: Image.Image, prompt: str, max_new_tokens: int = 260) -> str:
    model, processor = load_model()
    img = prepare_image(image)
    messages = [{"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt}]}]
    text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    inputs = processor(text=[text], images=[img], return_tensors="pt")
    if _device != "cpu":
        inputs = inputs.to(_device)
    with torch.inference_mode():
        out = model.generate(**inputs, max_new_tokens=max_new_tokens, do_sample=False)
    new_tokens = out[:, inputs.input_ids.shape[1] :]
    return processor.batch_decode(new_tokens, skip_special_tokens=True)[0]


def handle_image(payload: dict) -> str:
    raw_bytes = base64.b64decode(payload["data_base64"])
    image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    prompt = payload["prompt"]
    max_new_tokens = int(payload.get("max_new_tokens", 260))
    return run_vlm(image, prompt, max_new_tokens=max_new_tokens)


def handle_pdf_ocr(payload: dict) -> str:
    import fitz

    raw_bytes = base64.b64decode(payload["data_base64"])
    prompt = payload["prompt"]
    max_new_tokens = int(payload.get("max_new_tokens", 900))
    doc = fitz.open(stream=raw_bytes, filetype="pdf")
    all_lines = []
    for page in doc:
        pix = page.get_pixmap(dpi=150)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        text = run_vlm(img, prompt, max_new_tokens=max_new_tokens)
        for line in text.splitlines():
            if line.strip():
                all_lines.append(line.strip())
    return "\n".join(all_lines)


def main():
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            action = req.get("action")
            if action == "warmup":
                only_if_cached = bool(req.get("only_if_cached", False))
                m, _ = load_model(only_if_cached=only_if_cached)
                result_text = f"ready:{_device}" if m is not None else "not_cached"
            elif action == "image":
                result_text = handle_image(req)
            elif action == "pdf_ocr":
                result_text = handle_pdf_ocr(req)
            else:
                raise ValueError(f"Unknown action: {action}")
            resp = {"id": req_id, "ok": True, "text": result_text}
        except Exception as exc:
            resp = {"id": req_id, "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(resp) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
