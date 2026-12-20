"""CPU Training & Evaluation Harness for Module 4 YOLOv8n Civic Detector."""

from __future__ import annotations

import json
import os
import resource
import shutil
import statistics
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Force offline/quiet Ultralytics telemetry before import
os.environ.setdefault("YOLO_VERBOSE", "False")

from ultralytics import YOLO

from data.cv_dataset import CLASS_NAMES, DATASET_NAME, IS_SYNTHETIC, build_yolo_dataset_on_disk

ARTIFACT_DIR = Path(__file__).resolve().parent / "artifacts"
DATASET_DIR = ARTIFACT_DIR / "cv_dataset"
RUNS_DIR = ARTIFACT_DIR / "cv_runs"
BASE_WEIGHTS_PATH = ARTIFACT_DIR / "yolov8n.pt"
MODEL_OUT_PATH = ARTIFACT_DIR / "civic_yolov8n.pt"
REPORT_PATH = ARTIFACT_DIR / "cv_evaluation_report.json"


def _peak_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def _bbox_iou_xyxy(box_a: list[float], box_b: list[float]) -> float:
    ax1, ay1, ax2, ay2 = box_a
    bx1, by1, bx2, by2 = box_b
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    area_a = max(0.0, ax2 - ax1) * max(0.0, ay2 - ay1)
    area_b = max(0.0, bx2 - bx1) * max(0.0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 1e-9 else 0.0


def _yolo_to_xyxy(xc: float, yc: float, w: float, h: float) -> list[float]:
    return [xc - w / 2.0, yc - h / 2.0, xc + w / 2.0, yc + h / 2.0]


def main() -> None:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    if DATASET_DIR.exists():
        shutil.rmtree(DATASET_DIR)
    if RUNS_DIR.exists():
        shutil.rmtree(RUNS_DIR)

    dataset_info = build_yolo_dataset_on_disk(
        output_dir=DATASET_DIR,
        seed=42,
        train_count=144,
        val_count=48,
    )

    # Load base pretrained YOLOv8n weights cached inside ml-service/artifacts
    base_source = str(BASE_WEIGHTS_PATH) if BASE_WEIGHTS_PATH.exists() else "yolov8n.pt"
    model = YOLO(base_source)
    if not BASE_WEIGHTS_PATH.exists() and Path("yolov8n.pt").exists():
        shutil.move("yolov8n.pt", str(BASE_WEIGHTS_PATH))
        model = YOLO(str(BASE_WEIGHTS_PATH))

    t_train_start = time.perf_counter()
    model.train(
        data=dataset_info["datasetYaml"],
        epochs=20,
        imgsz=256,
        batch=16,
        device="cpu",
        workers=2,
        patience=10,
        project=str(RUNS_DIR),
        name="civic_yolov8n",
        exist_ok=True,
        verbose=False,
        plots=False,
    )
    train_seconds = round(time.perf_counter() - t_train_start, 2)

    best_weights = RUNS_DIR / "civic_yolov8n" / "weights" / "best.pt"
    if not best_weights.exists():
        best_weights = RUNS_DIR / "civic_yolov8n" / "weights" / "last.pt"
    shutil.copy2(best_weights, MODEL_OUT_PATH)

    trained_model = YOLO(str(MODEL_OUT_PATH))

    # Official Ultralytics validation pass (mAP@0.5, mAP@0.5:0.95, Precision, Recall)
    val_metrics = trained_model.val(
        data=dataset_info["datasetYaml"],
        imgsz=256,
        batch=16,
        device="cpu",
        workers=2,
        verbose=False,
        plots=False,
    )

    box_res = val_metrics.box
    per_class_map50 = {}
    for cls_idx, cls_name in enumerate(CLASS_NAMES):
        try:
            ap50_val = float(box_res.ap50[cls_idx]) if hasattr(box_res, "ap50") and len(box_res.ap50) > cls_idx else 0.0
        except Exception:
            ap50_val = 0.0
        per_class_map50[cls_name] = round(ap50_val, 4)

    # Explicit frame-by-frame CPU inference pass measuring latency, IoU>=0.50 FP/FN, & hard-negative FP rate
    conf_thresh = 0.28
    # Warm up CPU graph
    trained_model.predict(dataset_info["valManifest"][0]["imagePath"], imgsz=256, conf=conf_thresh, device="cpu", verbose=False)

    latencies_ms: list[float] = []
    class_stats: dict[str, dict[str, int]] = {name: {"tp": 0, "fp": 0, "fn": 0} for name in CLASS_NAMES}
    negative_images_total = 0
    negative_images_with_fp = 0
    image_cls_correct = 0

    for entry in dataset_info["valManifest"]:
        t0 = time.perf_counter()
        preds = trained_model.predict(
            entry["imagePath"],
            imgsz=256,
            conf=conf_thresh,
            iou=0.45,
            device="cpu",
            verbose=False,
        )
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        pred_boxes: list[dict[str, Any]] = []
        if preds and preds[0].boxes is not None and len(preds[0].boxes) > 0:
            boxes_obj = preds[0].boxes
            xyxyn = boxes_obj.xyxyn.cpu().tolist()
            confs = boxes_obj.conf.cpu().tolist()
            clses = boxes_obj.cls.cpu().tolist()
            for box_coords, conf_val, cls_val in zip(xyxyn, confs, clses):
                c_idx = int(cls_val)
                if 0 <= c_idx < len(CLASS_NAMES):
                    pred_boxes.append(
                        {
                            "className": CLASS_NAMES[c_idx],
                            "conf": float(conf_val),
                            "xyxy": [float(v) for v in box_coords],
                        }
                    )

        gt_boxes = [
            {
                "className": g["className"],
                "xyxy": _yolo_to_xyxy(*g["bbox"]),
                "matched": False,
            }
            for g in entry["groundTruthBoxes"]
        ]

        if entry["isNegative"]:
            negative_images_total += 1
            if len(pred_boxes) > 0:
                negative_images_with_fp += 1
            else:
                image_cls_correct += 1
        else:
            gt_classes = {g["className"] for g in gt_boxes}
            top_pred_class = max(pred_boxes, key=lambda b: b["conf"])["className"] if pred_boxes else None
            if top_pred_class in gt_classes:
                image_cls_correct += 1

        # Greedy highest-confidence matching at IoU >= 0.50
        for p in sorted(pred_boxes, key=lambda b: b["conf"], reverse=True):
            best_iou = 0.0
            best_gt = None
            for g in gt_boxes:
                if g["matched"] or g["className"] != p["className"]:
                    continue
                iou_val = _bbox_iou_xyxy(p["xyxy"], g["xyxy"])
                if iou_val >= 0.50 and iou_val > best_iou:
                    best_iou = iou_val
                    best_gt = g
            if best_gt is not None:
                best_gt["matched"] = True
                class_stats[p["className"]]["tp"] += 1
            else:
                class_stats[p["className"]]["fp"] += 1

        for g in gt_boxes:
            if not g["matched"]:
                class_stats[g["className"]]["fn"] += 1

    per_class_report = {}
    total_tp = total_fp = total_fn = 0
    for name in CLASS_NAMES:
        tp = class_stats[name]["tp"]
        fp = class_stats[name]["fp"]
        fn = class_stats[name]["fn"]
        total_tp += tp
        total_fp += fp
        total_fn += fn
        prec = tp / max(1, tp + fp)
        rec = tp / max(1, tp + fn)
        f1 = (2 * prec * rec) / max(1e-9, prec + rec) if (prec + rec) > 0 else 0.0
        per_class_report[name] = {
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
            "ap50": per_class_map50[name],
        }

    overall_prec = total_tp / max(1, total_tp + total_fp)
    overall_rec = total_tp / max(1, total_tp + total_fn)

    report = {
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
        "modelVersion": "cv-yolov8n-opencv-v1.0",
        "architecture": "YOLOv8n (transfer-learned from yolov8n.pt, imgsz=256, 3 classes) + OpenCV Quality/SSIM Diagnostics",
        "isSyntheticBenchmark": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "datasetNote": (
            "Evaluated on 48 held-out domain-randomized synthetic urban images across 3 scoped civic classes "
            "(pothole, garbage_accumulation, infrastructure_damage) plus 12 hard-negative clean/puddle/manhole scenes. "
            "Not trained for interior plumbing, electrical wires, or unrelated categories."
        ),
        "supportedClasses": CLASS_NAMES,
        "trainSeconds": train_seconds,
        "weightsSizeMb": round(MODEL_OUT_PATH.stat().st_size / (1024 * 1024), 2),
        "peakRssMb": _peak_rss_mb(),
        "splitDistribution": dataset_info["distribution"],
        "confidenceThreshold": conf_thresh,
        "ultralyticsValMetrics": {
            "precision": round(float(box_res.mp), 4),
            "recall": round(float(box_res.mr), 4),
            "mAP50": round(float(box_res.map50), 4),
            "mAP50_95": round(float(box_res.map), 4),
        },
        "operatingPointMetrics": {
            "boxPrecision": round(overall_prec, 4),
            "boxRecall": round(overall_rec, 4),
            "totalTruePositives": total_tp,
            "totalFalsePositives": total_fp,
            "totalFalseNegatives": total_fn,
            "hardNegativeImages": negative_images_total,
            "hardNegativeFalsePositiveImages": negative_images_with_fp,
            "hardNegativeFalsePositiveRate": round(negative_images_with_fp / max(1, negative_images_total), 4),
            "imageClassificationAccuracy": round(image_cls_correct / max(1, len(dataset_info["valManifest"])), 4),
        },
        "perClassMetrics": per_class_report,
        "latencyMs": {
            "meanMs": round(statistics.mean(latencies_ms), 2),
            "p50Ms": round(statistics.median(latencies_ms), 2),
            "p95Ms": round(sorted(latencies_ms)[min(len(latencies_ms) - 1, int(0.95 * len(latencies_ms)))], 2),
        },
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
