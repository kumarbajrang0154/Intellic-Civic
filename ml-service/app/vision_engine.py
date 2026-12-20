from __future__ import annotations

import base64
import hashlib
import ipaddress
import os
import socket
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

import cv2
import numpy as np

os.environ.setdefault("YOLO_VERBOSE", "False")

CV_MODEL_VERSION = "cv-yolov8n-opencv-v1.0"
CV_MODEL_NAME = "YOLOv8n Civic Hazard Detector + OpenCV Quality & SSIM Engine"
DEFAULT_MODEL_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "civic_yolov8n.pt"
SUPPORTED_CLASSES = ("pothole", "garbage_accumulation", "infrastructure_damage")
MAX_IMAGE_BYTES = 8 * 1024 * 1024  # 8 MB cap

CLASS_TAXONOMY_MAP: dict[str, dict[str, str]] = {
    "pothole": {
        "label": "Pothole / Road Crater",
        "suggestedCategory": "Roads & Infrastructure",
        "suggestedDepartment": "Public Works Department",
    },
    "garbage_accumulation": {
        "label": "Garbage Accumulation",
        "suggestedCategory": "Sanitation & Solid Waste",
        "suggestedDepartment": "Sanitation Department",
    },
    "infrastructure_damage": {
        "label": "Visible Infrastructure Damage",
        "suggestedCategory": "Roads & Infrastructure",
        "suggestedDepartment": "Public Works Department",
    },
}

UNSUPPORTED_SCOPE_NOTE = (
    "Trained strictly on 3 visual classes (pothole, garbage_accumulation, infrastructure_damage). "
    "Cannot classify non-visual faults (electrical wiring, water pressure, noise) or unsupported objects."
)


def _is_safe_public_hostname(hostname: str) -> bool:
    if not hostname:
        return False
    lowered = hostname.strip().lower()
    if lowered in {"localhost", "metadata.google.internal"} or lowered.endswith(".local"):
        return False
    try:
        infos = socket.getaddrinfo(lowered, None)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        ip_str = info[4][0]
        try:
            ip_obj = ipaddress.ip_address(ip_str.split("%")[0])
        except ValueError:
            return False
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_multicast
            or ip_obj.is_reserved
            or ip_obj.is_unspecified
        ):
            return False
    return True


def decode_image_source(image_input: str) -> tuple[np.ndarray | None, str, str | None]:
    """Decodes Base64 data URIs or verified public HTTP(S) image URLs into BGR OpenCV arrays."""
    raw = (image_input or "").strip()
    if not raw:
        return None, "", "Empty image source provided."

    if raw.startswith("data:image/"):
        try:
            header, b64_data = raw.split(",", 1)
            if ";base64" not in header.lower():
                return None, "", "Only base64-encoded data URIs are supported."
            decoded = base64.b64decode(b64_data, validate=True)
            if len(decoded) > MAX_IMAGE_BYTES:
                return None, "", "Decoded image exceeds 8 MB safety limit."
            arr = np.frombuffer(decoded, dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is None or img.size == 0:
                return None, "", "Unable to decode image pixel buffer."
            img_hash = hashlib.sha256(decoded).hexdigest()
            return img, img_hash, None
        except Exception:
            return None, "", "Malformed base64 image payload."

    if raw.startswith("http://") or raw.startswith("https://"):
        parsed = urllib.parse.urlparse(raw)
        if not _is_safe_public_hostname(parsed.hostname or ""):
            return None, "", "Image URL host blocked by SSRF safety policy."
        try:
            req = urllib.request.Request(
                raw,
                headers={"User-Agent": "IntelliCivic-CV-Verifier/1.0"},
                method="GET",
            )
            with urllib.request.urlopen(req, timeout=5.0) as resp:
                data = resp.read(MAX_IMAGE_BYTES + 1)
            if len(data) > MAX_IMAGE_BYTES:
                return None, "", "Downloaded image exceeds 8 MB limit."
            arr = np.frombuffer(data, dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is None or img.size == 0:
                return None, "", "Downloaded URL did not contain a valid image."
            img_hash = hashlib.sha256(data).hexdigest()
            return img, img_hash, None
        except Exception:
            return None, "", "Image URL could not be fetched for CV decoding."

    return None, "", "Unsupported image source scheme; provide an image data URI or public HTTPS URL."


def inspect_image_quality(img: np.ndarray) -> dict[str, Any]:
    """Computes physical OpenCV image quality diagnostics for evidence assistance."""
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    brightness = float(np.mean(gray))
    contrast = float(np.std(gray))
    edges = cv2.Canny(gray, 80, 160)
    edge_density = float(np.mean(edges > 0))

    is_blurry = sharpness < 40.0
    is_low_res = min(h, w) < 160
    is_poor_lighting = brightness < 38.0 or brightness > 228.0

    quality_notes: list[str] = []
    if is_low_res:
        quality_notes.append(f"Low image resolution ({w}x{h}px); closer higher-resolution photo advised.")
    if is_blurry:
        quality_notes.append(
            f"Motion or focus blur detected (Laplacian variance {sharpness:.1f} < 40.0); stabilize camera."
        )
    if brightness < 38.0:
        quality_notes.append(
            f"Underexposed scene (mean luminance {brightness:.1f}/255); capture in brighter lighting or use flash."
        )
    elif brightness > 228.0:
        quality_notes.append(
            f"Overexposed highlights (mean luminance {brightness:.1f}/255); avoid harsh direct glare."
        )
    if not quality_notes:
        quality_notes.append(
            f"Clear capture ({w}x{h}px, sharpness {sharpness:.1f}, luminance {brightness:.0f}/255)."
        )

    return {
        "width": int(w),
        "height": int(h),
        "sharpnessScore": round(sharpness, 2),
        "brightnessScore": round(brightness, 2),
        "contrastScore": round(contrast, 2),
        "edgeDensity": round(edge_density, 4),
        "isBlurry": is_blurry,
        "isPoorLighting": is_poor_lighting,
        "isLowResolution": is_low_res,
        "qualityNotes": quality_notes,
    }


def compute_ssim_2d(img_a: np.ndarray, img_b: np.ndarray) -> float:
    """Computes grayscale Windowed SSIM over aligned 256x256 OpenCV frames."""
    a = cv2.resize(cv2.cvtColor(img_a, cv2.COLOR_BGR2GRAY), (256, 256)).astype(np.float64)
    b = cv2.resize(cv2.cvtColor(img_b, cv2.COLOR_BGR2GRAY), (256, 256)).astype(np.float64)

    c1 = (0.01 * 255) ** 2
    c2 = (0.03 * 255) ** 2
    mu1 = cv2.GaussianBlur(a, (11, 11), 1.5)
    mu2 = cv2.GaussianBlur(b, (11, 11), 1.5)
    mu1_sq = mu1 * mu1
    mu2_sq = mu2 * mu2
    mu1_mu2 = mu1 * mu2

    sigma1_sq = cv2.GaussianBlur(a * a, (11, 11), 1.5) - mu1_sq
    sigma2_sq = cv2.GaussianBlur(b * b, (11, 11), 1.5) - mu2_sq
    sigma12 = cv2.GaussianBlur(a * b, (11, 11), 1.5) - mu1_mu2

    num = (2 * mu1_mu2 + c1) * (2 * sigma12 + c2)
    den = (mu1_sq + mu2_sq + c1) * (sigma1_sq + sigma2_sq + c2)
    ssim_map = num / np.maximum(den, 1e-12)
    return round(float(np.clip(np.mean(ssim_map), -1.0, 1.0)), 4)


def compute_hsv_hist_similarity(img_a: np.ndarray, img_b: np.ndarray) -> float:
    hsv_a = cv2.cvtColor(cv2.resize(img_a, (256, 256)), cv2.COLOR_BGR2HSV)
    hsv_b = cv2.cvtColor(cv2.resize(img_b, (256, 256)), cv2.COLOR_BGR2HSV)
    hist_a = cv2.calcHist([hsv_a], [0, 1], None, [24, 24], [0, 180, 0, 256])
    hist_b = cv2.calcHist([hsv_b], [0, 1], None, [24, 24], [0, 180, 0, 256])
    cv2.normalize(hist_a, hist_a, 0, 1, cv2.NORM_MINMAX)
    cv2.normalize(hist_b, hist_b, 0, 1, cv2.NORM_MINMAX)
    corr = float(cv2.compareHist(hist_a, hist_b, cv2.HISTCMP_CORREL))
    return round(float(np.clip(corr, -1.0, 1.0)), 4)


class CivicVisionEngine:
    """Lazy CPU YOLOv8n Civic Object Detector + OpenCV Quality & Before/After Engine."""

    def __init__(self, model_path: Path = DEFAULT_MODEL_PATH):
        self.model_path = model_path
        self._yolo_model: Any | None = None
        self._lock = threading.Lock()

    @property
    def is_weights_cached(self) -> bool:
        return self.model_path.exists()

    @property
    def is_model_loaded(self) -> bool:
        return self._yolo_model is not None

    def ensure_loaded(self) -> bool:
        if self._yolo_model is not None:
            return True
        with self._lock:
            if self._yolo_model is not None:
                return True
            if not self.model_path.exists():
                return False
            from ultralytics import YOLO

            self._yolo_model = YOLO(str(self.model_path))
            return True

    def _run_yolo_detections(self, img: np.ndarray, conf_threshold: float = 0.28) -> list[dict[str, Any]]:
        if not self.ensure_loaded():
            return []
        results = self._yolo_model.predict(
            img,
            imgsz=256,
            conf=conf_threshold,
            iou=0.45,
            device="cpu",
            verbose=False,
        )
        detections: list[dict[str, Any]] = []
        if results and results[0].boxes is not None and len(results[0].boxes) > 0:
            boxes_obj = results[0].boxes
            xyxyn = boxes_obj.xyxyn.cpu().tolist()
            confs = boxes_obj.conf.cpu().tolist()
            clses = boxes_obj.cls.cpu().tolist()
            names_map = results[0].names or {i: n for i, n in enumerate(SUPPORTED_CLASSES)}

            for coords, conf_val, cls_val in zip(xyxyn, confs, clses):
                c_idx = int(cls_val)
                cls_name = str(names_map.get(c_idx, SUPPORTED_CLASSES[c_idx] if c_idx < len(SUPPORTED_CLASSES) else "unknown"))
                if cls_name not in CLASS_TAXONOMY_MAP:
                    continue
                x1, y1, x2, y2 = [round(float(np.clip(v, 0.0, 1.0)), 4) for v in coords]
                area_pct = round(max(0.0, x2 - x1) * max(0.0, y2 - y1) * 100.0, 2)
                tax = CLASS_TAXONOMY_MAP[cls_name]
                detections.append(
                    {
                        "className": cls_name,
                        "label": tax["label"],
                        "confidence": round(float(conf_val), 4),
                        "bbox": [x1, y1, x2, y2],
                        "areaPct": area_pct,
                        "suggestedCategory": tax["suggestedCategory"],
                        "suggestedDepartment": tax["suggestedDepartment"],
                    }
                )
        detections.sort(key=lambda d: d["confidence"], reverse=True)
        return detections

    def analyze_image(
        self,
        image_input: str,
        conf_threshold: float = 0.28,
        complaint_hint: str | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        img, img_hash, decode_err = decode_image_source(image_input)
        if img is None:
            return {
                "ok": False,
                "error": decode_err or "Failed to decode image.",
                "modelName": CV_MODEL_NAME,
                "modelVersion": CV_MODEL_VERSION,
                "provider": "python-yolo-opencv",
                "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
            }

        quality = inspect_image_quality(img)
        weights_ready = self.ensure_loaded()
        detections = self._run_yolo_detections(img, conf_threshold=conf_threshold) if weights_ready else []

        top_det = detections[0] if detections else None
        if not weights_ready:
            status_str = "MODEL_UNAVAILABLE"
        elif quality["isBlurry"] and not top_det:
            status_str = "POOR_IMAGE_QUALITY"
        elif top_det is not None:
            status_str = "DETECTED"
        else:
            status_str = "NO_TRAINED_DETECTION"

        evidence_tips = list(quality["qualityNotes"])
        if top_det:
            evidence_tips.append(
                f"Detected {len(detections)} {top_det['label']} region(s) (top confidence {round(top_det['confidence'] * 100)}%)."
            )
            if complaint_hint:
                evidence_tips.append(
                    f"Visual issue mapped to {top_det['suggestedCategory']} ({top_det['suggestedDepartment']})."
                )
        else:
            evidence_tips.append(UNSUPPORTED_SCOPE_NOTE)

        return {
            "ok": True,
            "imageHash": img_hash,
            "modelName": CV_MODEL_NAME,
            "modelVersion": CV_MODEL_VERSION,
            "provider": "python-yolo-opencv",
            "status": status_str,
            "supportedClasses": list(SUPPORTED_CLASSES),
            "scopeNote": UNSUPPORTED_SCOPE_NOTE,
            "predictedClass": top_det["className"] if top_det else None,
            "predictedLabel": top_det["label"] if top_det else None,
            "suggestedCategory": top_det["suggestedCategory"] if top_det else None,
            "suggestedDepartment": top_det["suggestedDepartment"] if top_det else None,
            "detectionCount": len(detections),
            "topConfidence": top_det["confidence"] if top_det else None,
            "detections": detections,
            "quality": quality,
            "qualityNotes": evidence_tips,
            "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
        }

    def verify_before_after(
        self,
        before_image: str,
        after_image: str,
        conf_threshold: float = 0.28,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        before_img, before_hash, before_err = decode_image_source(before_image)
        if before_img is None:
            return {"ok": False, "error": f"BEFORE image: {before_err}"}
        after_img, after_hash, after_err = decode_image_source(after_image)
        if after_img is None:
            return {"ok": False, "error": f"AFTER image: {after_err}"}

        before_det = self._run_yolo_detections(before_img, conf_threshold=conf_threshold)
        after_det = self._run_yolo_detections(after_img, conf_threshold=conf_threshold)
        before_quality = inspect_image_quality(before_img)
        after_quality = inspect_image_quality(after_img)

        ssim = compute_ssim_2d(before_img, after_img)
        hist_corr = compute_hsv_hist_similarity(before_img, after_img)
        a_res = cv2.resize(before_img, (256, 256)).astype(np.float32)
        b_res = cv2.resize(after_img, (256, 256)).astype(np.float32)
        abs_diff = np.abs(a_res - b_res) / 255.0
        change_ratio = round(float(np.mean(abs_diff)), 4)
        p99_local_diff = round(float(np.percentile(abs_diff, 99)), 4)

        before_max_conf = before_det[0]["confidence"] if before_det else 0.0
        after_max_conf = after_det[0]["confidence"] if after_det else 0.0
        hazard_cleared = (len(before_det) > 0 and len(after_det) == 0) or (
            len(after_det) < len(before_det) and after_max_conf < before_max_conf - 0.12
        )

        same_hash = bool(before_hash and before_hash == after_hash)
        # Re-compressed duplicate copies show high SSIM and minimal localized max patch change
        near_identical = same_hash or (
            not hazard_cleared and ssim >= 0.85 and p99_local_diff < 0.08 and change_ratio < 0.03
        ) or (ssim >= 0.985 and p99_local_diff < 0.05)

        # Conservative pixel & YOLO evidence assessment
        if near_identical:
            work_verified = False
            issue_resolved = False
            same_location_likelihood = 1.0
            confidence = 0.96
            summary = (
                f"Rejected: BEFORE and AFTER photographs are visually identical (SSIM={ssim:.3f}, delta={change_ratio:.3f}). "
                "Upload a distinct post-repair photo."
            )
        elif hist_corr < 0.12 and ssim < 0.08:
            work_verified = False
            issue_resolved = False
            same_location_likelihood = round(max(0.05, (hist_corr + 1.0) * 0.25), 2)
            confidence = 0.62
            summary = (
                f"Low visual scene alignment between BEFORE and AFTER captures (SSIM={ssim:.3f}, color corr={hist_corr:.2f}). "
                "Manual officer inspection required."
            )
        elif hazard_cleared:
            work_verified = True
            issue_resolved = len(after_det) == 0
            same_location_likelihood = round(max(0.55, min(0.95, 0.5 + 0.45 * max(0.0, hist_corr))), 2)
            confidence = round(min(0.92, 0.72 + 0.2 * max(0.0, before_max_conf - after_max_conf)), 2)
            summary = (
                f"OpenCV+YOLO detected repair completion: BEFORE hazards={len(before_det)}, AFTER hazards={len(after_det)} "
                f"(SSIM={ssim:.3f}, surface change={round(change_ratio * 100)}%)."
            )
        elif change_ratio >= 0.06:
            work_verified = True
            issue_resolved = len(after_det) == 0
            same_location_likelihood = round(max(0.45, min(0.9, 0.45 + 0.45 * max(0.0, hist_corr))), 2)
            confidence = 0.68
            summary = (
                f"Distinct post-work site surface change observed ({round(change_ratio * 100)}% pixel delta, "
                f"SSIM={ssim:.3f}; AFTER hazard detections={len(after_det)}). Officer confirmation advised."
            )
        else:
            work_verified = False
            issue_resolved = False
            same_location_likelihood = round(max(0.5, ssim), 2)
            confidence = 0.6
            summary = (
                f"Minimal repair change measured (pixel delta={round(change_ratio * 100)}%, SSIM={ssim:.3f}, "
                f"AFTER hazards={len(after_det)}). Manual review required."
            )

        return {
            "ok": True,
            "modelVersion": CV_MODEL_VERSION,
            "provider": "python-yolo-opencv",
            "workVerified": work_verified,
            "issueResolved": issue_resolved,
            "sameLocationLikelihood": same_location_likelihood,
            "confidence": confidence,
            "summary": summary,
            "metrics": {
                "ssim": ssim,
                "histogramCorrelation": hist_corr,
                "pixelChangeRatio": change_ratio,
                "sameImageDetected": near_identical,
                "beforeDetectionCount": len(before_det),
                "afterDetectionCount": len(after_det),
                "beforeQuality": before_quality,
                "afterQuality": after_quality,
                "beforeDetections": before_det,
                "afterDetections": after_det,
            },
            "inferenceMs": int(round((time.perf_counter() - started) * 1000.0)),
        }
