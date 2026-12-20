"""Reproducible Domain-Randomized Urban Civic Computer Vision Dataset Generator.

HONESTY & TRANSPARENCY NOTICE:
All images & YOLO bounding-box annotations generated here are synthetic procedural
urban scenes (IS_SYNTHETIC = True) rendered with OpenCV (asphalt grain, perspective
shadows, lighting variation, rain reflections, occlusions, and hard-negative
distractors) for deterministic CPU training and offline evaluation of YOLOv8n across
3 strictly scoped hazard classes:
  0: pothole
  1: garbage_accumulation
  2: infrastructure_damage
Plus 25% negative/clean & hard-negative distractor images (no bounding boxes)
explicitly measuring False Positive resistance.
"""

from __future__ import annotations

import math
import random
from pathlib import Path
from typing import Any

import cv2
import numpy as np

IS_SYNTHETIC = True
DATASET_NAME = "IntelliCivic Synthetic Urban Hazard Detection Benchmark (v1.0)"
CLASS_NAMES = ["pothole", "garbage_accumulation", "infrastructure_damage"]
IMAGE_SIZE = 320


def _noisy_pavement_background(rng: random.Random, np_rng: np.random.Generator, size: int = IMAGE_SIZE) -> np.ndarray:
    """Renders realistic weathered asphalt/concrete/sidewalk textures with shadows."""
    palette_style = rng.choice(["asphalt", "damp_asphalt", "concrete", "brick_shoulder"])
    if palette_style == "asphalt":
        base_bgr = np.array([rng.randint(58, 86), rng.randint(58, 86), rng.randint(60, 88)], dtype=np.float32)
    elif palette_style == "damp_asphalt":
        base_bgr = np.array([rng.randint(42, 65), rng.randint(44, 66), rng.randint(46, 68)], dtype=np.float32)
    elif palette_style == "concrete":
        base_bgr = np.array([rng.randint(115, 148), rng.randint(118, 152), rng.randint(120, 154)], dtype=np.float32)
    else:
        base_bgr = np.array([rng.randint(76, 102), rng.randint(84, 112), rng.randint(96, 126)], dtype=np.float32)

    img = np.ones((size, size, 3), dtype=np.float32) * base_bgr

    # Multi-scale gravel/grain noise
    fine = np_rng.normal(0.0, rng.uniform(6.5, 13.0), (size, size, 1)).astype(np.float32)
    coarse_small = np_rng.normal(0.0, rng.uniform(5.0, 11.0), (size // 8, size // 8, 1)).astype(np.float32)
    coarse = cv2.resize(coarse_small, (size, size), interpolation=cv2.INTER_CUBIC)[..., None]
    img += fine + coarse

    # Directional lighting / solar illumination gradient
    grad_x = np.linspace(rng.uniform(-18, 18), rng.uniform(-18, 18), size, dtype=np.float32)[None, :, None]
    grad_y = np.linspace(rng.uniform(-14, 14), rng.uniform(-14, 14), size, dtype=np.float32)[:, None, None]
    img += grad_x + grad_y

    # Subtle ambient street/curb seams or subtle lane line
    if rng.random() < 0.45:
        y_seam = rng.randint(25, size - 25)
        cv2.line(
            img,
            (0, y_seam),
            (size, y_seam + rng.randint(-15, 15)),
            (float(base_bgr[0] * 0.72), float(base_bgr[1] * 0.72), float(base_bgr[2] * 0.72)),
            rng.randint(1, 2),
        )
    if rng.random() < 0.35:
        x_lane = rng.randint(20, size - 20)
        cv2.line(img, (x_lane, 0), (x_lane + rng.randint(-20, 20), size), (195, 195, 185), rng.randint(2, 4))

    return np.clip(img, 0, 255).astype(np.uint8)


def _draw_pothole(
    img: np.ndarray,
    rng: random.Random,
    np_rng: np.random.Generator,
    cx: int,
    cy: int,
    rx: int,
    ry: int,
) -> tuple[float, float, float, float]:
    """Draws irregular recessed asphalt cavity with rim lighting, gravel interior & edge cracks."""
    h, w = img.shape[:2]
    num_pts = 18
    poly_pts = []
    rot = rng.uniform(0, math.pi)
    for k in range(num_pts):
        ang = (2 * math.pi * k) / num_pts
        r_jitter = rng.uniform(0.76, 1.18)
        lx = rx * r_jitter * math.cos(ang)
        ly = ry * r_jitter * math.sin(ang)
        px = int(round(cx + lx * math.cos(rot) - ly * math.sin(rot)))
        py = int(round(cy + lx * math.sin(rot) + ly * math.cos(rot)))
        poly_pts.append([max(4, min(w - 5, px)), max(4, min(h - 5, py))])
    pts = np.array(poly_pts, dtype=np.int32)

    mask = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(mask, [pts], 255)
    inner_pts = ((pts - np.array([cx, cy])) * 0.68 + np.array([cx, cy])).astype(np.int32)
    inner_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(inner_mask, [inner_pts], 255)

    # Eroded outer edge halo + deep shadowed center
    work = img.astype(np.float32)
    eroded_rim = cv2.dilate(mask, np.ones((7, 7), np.uint8)) - mask
    work[eroded_rim > 0] = work[eroded_rim > 0] * 0.65 + np.array([35, 38, 42], dtype=np.float32) * 0.35

    gravel = np_rng.normal(0.0, 14.0, (h, w, 3)).astype(np.float32)
    cavity_tone = np.array([rng.randint(24, 42), rng.randint(26, 46), rng.randint(28, 48)], dtype=np.float32)
    deep_tone = np.array([rng.randint(15, 30), rng.randint(22, 38), rng.randint(24, 40)], dtype=np.float32)
    work[mask > 0] = cavity_tone + gravel[mask > 0]
    work[inner_mask > 0] = deep_tone + gravel[inner_mask > 0] * 0.6

    # Optional muddy rainwater pool inside cavity
    if rng.random() < 0.45:
        muddy = np.array([rng.randint(52, 74), rng.randint(62, 82), rng.randint(58, 76)], dtype=np.float32)
        mud_mask = cv2.erode(inner_mask, np.ones((5, 5), np.uint8))
        work[mud_mask > 0] = muddy + gravel[mud_mask > 0] * 0.25

    img[:] = np.clip(work, 0, 255).astype(np.uint8)

    # Radiating asphalt crack tendrils around rim
    for _ in range(rng.randint(2, 4)):
        ang = rng.uniform(0, 2 * math.pi)
        p1 = (int(cx + rx * 0.85 * math.cos(ang)), int(cy + ry * 0.85 * math.sin(ang)))
        p2 = (
            int(max(2, min(w - 3, p1[0] + rng.randint(12, 26) * math.cos(ang)))),
            int(max(2, min(h - 3, p1[1] + rng.randint(12, 26) * math.sin(ang)))),
        )
        cv2.line(img, p1, p2, (28, 28, 30), rng.randint(1, 2))

    x_min, y_min = np.min(pts, axis=0)
    x_max, y_max = np.max(pts, axis=0)
    return (
        ((x_min + x_max) / 2.0) / w,
        ((y_min + y_max) / 2.0) / h,
        max(12.0, float(x_max - x_min + 6)) / w,
        max(12.0, float(y_max - y_min + 6)) / h,
    )


def _draw_garbage_pile(
    img: np.ndarray,
    rng: random.Random,
    np_rng: np.random.Generator,
    cx: int,
    cy: int,
    rx: int,
    ry: int,
) -> tuple[float, float, float, float]:
    """Draws heterogeneous street garbage accumulation (bags, cardboard, bottles, organic clutter)."""
    h, w = img.shape[:2]
    trash_colors = [
        (36, 36, 38),     # black trash bag
        (215, 220, 225),  # white plastic
        (170, 110, 48),   # blue polythene (BGR)
        (82, 128, 168),   # cardboard box
        (60, 155, 88),    # green waste/wrapper
        (55, 165, 205),   # yellow/amber wrapper
        (78, 72, 156),    # faded red/organic waste
    ]

    # Ground contact shadow
    cv2.ellipse(img, (cx, min(h - 5, cy + int(ry * 0.28))), (int(rx * 0.95), int(ry * 0.72)), 0, 0, 360, (38, 40, 42), -1)

    all_x, all_y = [], []
    num_items = rng.randint(9, 16)
    for _ in range(num_items):
        ox = int(np.clip(cx + rng.gauss(0, rx * 0.42), 10, w - 11))
        oy = int(np.clip(cy + rng.gauss(0, ry * 0.42), 10, h - 11))
        irx = rng.randint(max(6, rx // 5), max(10, rx // 2))
        iry = rng.randint(max(6, ry // 5), max(10, ry // 2))
        color = rng.choice(trash_colors)
        jittered_c = tuple(int(np.clip(c + rng.randint(-15, 15), 10, 245)) for c in color)
        cv2.ellipse(img, (ox, oy), (irx, iry), rng.randint(0, 179), 0, 360, jittered_c, -1)
        # Crumple highlight/crease
        cv2.line(
            img,
            (max(2, ox - irx // 2), max(2, oy - iry // 3)),
            (min(w - 3, ox + irx // 2), min(h - 3, oy + iry // 3)),
            (min(255, jittered_c[0] + 35), min(255, jittered_c[1] + 35), min(255, jittered_c[2] + 35)),
            1,
        )
        all_x.extend([ox - irx, ox + irx])
        all_y.extend([oy - iry, oy + iry])

    # Local texture blend
    roi_x1, roi_x2 = max(2, min(all_x)), min(w - 2, max(all_x))
    roi_y1, roi_y2 = max(2, min(all_y)), min(h - 2, max(all_y))
    patch = img[roi_y1:roi_y2, roi_x1:roi_x2].astype(np.float32)
    if patch.size > 0:
        patch += np_rng.normal(0.0, 5.0, patch.shape).astype(np.float32)
        img[roi_y1:roi_y2, roi_x1:roi_x2] = np.clip(patch, 0, 255).astype(np.uint8)

    return (
        ((roi_x1 + roi_x2) / 2.0) / w,
        ((roi_y1 + roi_y2) / 2.0) / h,
        max(14.0, float(roi_x2 - roi_x1 + 4)) / w,
        max(14.0, float(roi_y2 - roi_y1 + 4)) / h,
    )


def _draw_infrastructure_damage(
    img: np.ndarray,
    rng: random.Random,
    np_rng: np.random.Generator,
    cx: int,
    cy: int,
    rx: int,
    ry: int,
) -> tuple[float, float, float, float]:
    """Draws structural concrete/curb spalling, fractured barrier/drain slabs, and jagged cracks."""
    h, w = img.shape[:2]
    x1 = max(6, cx - rx)
    y1 = max(6, cy - ry)
    x2 = min(w - 7, cx + rx)
    y2 = min(h - 7, cy + ry)

    # Structural concrete slab / curb block
    slab_color = (rng.randint(128, 165), rng.randint(132, 168), rng.randint(135, 170))
    cv2.rectangle(img, (x1, y1), (x2, y2), slab_color, -1)
    cv2.rectangle(img, (x1, y1), (x2, y2), (75, 78, 82), 2)

    # Chipped/spalled corners exposing darker aggregate interior
    chip_pts = np.array(
        [
            [x1 + rng.randint(4, max(8, rx // 2)), y1],
            [x2 - rng.randint(0, max(6, rx // 3)), y1 + rng.randint(8, max(12, ry // 2))],
            [cx + rng.randint(-8, 8), cy + rng.randint(-4, 10)],
            [x1 + rng.randint(2, max(8, rx // 3)), y2 - rng.randint(4, max(10, ry // 2))],
        ],
        dtype=np.int32,
    )
    cv2.fillPoly(img, [chip_pts], (rng.randint(45, 68), rng.randint(48, 70), rng.randint(52, 76)))

    # Bifurcated deep fracture lines across structural block
    for _ in range(rng.randint(3, 5)):
        px, py = cx + rng.randint(-rx // 3, rx // 3), cy + rng.randint(-ry // 3, ry // 3)
        poly = [(int(np.clip(px, x1 + 2, x2 - 2)), int(np.clip(py, y1 + 2, y2 - 2)))]
        for _step in range(rng.randint(3, 5)):
            px += rng.randint(-rx // 2, rx // 2)
            py += rng.randint(-ry // 2, ry // 2)
            poly.append((int(np.clip(px, x1 + 1, x2 - 1)), int(np.clip(py, y1 + 1, y2 - 1))))
        cv2.polylines(img, [np.array(poly, dtype=np.int32)], False, (20, 22, 24), rng.randint(2, 3))

    # Rebar/pipe exposed fracture glint on ~50% of structural damage cases
    if rng.random() < 0.5:
        cv2.line(
            img,
            (x1 + 6, cy + rng.randint(-6, 6)),
            (x2 - 6, cy + rng.randint(-6, 6)),
            (58, 74, 118),
            2,
        )

    patch = img[y1:y2, x1:x2].astype(np.float32)
    if patch.size > 0:
        patch += np_rng.normal(0.0, 6.0, patch.shape).astype(np.float32)
        img[y1:y2, x1:x2] = np.clip(patch, 0, 255).astype(np.uint8)

    return (
        ((x1 + x2) / 2.0) / w,
        ((y1 + y2) / 2.0) / h,
        max(16.0, float(x2 - x1 + 4)) / w,
        max(16.0, float(y2 - y1 + 4)) / h,
    )


def _draw_hard_negative_distractor(img: np.ndarray, rng: random.Random) -> None:
    """Adds benign urban features (intact manhole cover, shallow reflection puddle, tree shadow)."""
    h, w = img.shape[:2]
    style = rng.choice(["clean_road", "manhole_lid", "shadow_band", "wet_glare"])
    if style == "manhole_lid":
        cx, cy = rng.randint(80, w - 80), rng.randint(80, h - 80)
        r = rng.randint(22, 34)
        cv2.circle(img, (cx, cy), r + 3, (95, 98, 102), -1)
        cv2.circle(img, (cx, cy), r, (64, 67, 72), -1)
        cv2.circle(img, (cx, cy), r - 4, (52, 55, 58), 2)
    elif style == "shadow_band":
        pts = np.array(
            [
                [0, rng.randint(40, h // 2)],
                [w, rng.randint(20, h // 2 + 40)],
                [w, rng.randint(h // 2 + 50, h - 20)],
                [0, rng.randint(h // 2 + 30, h - 30)],
            ],
            dtype=np.int32,
        )
        overlay = img.copy()
        cv2.fillPoly(overlay, [pts], (25, 25, 28))
        cv2.addWeighted(overlay, 0.35, img, 0.65, 0, img)
    elif style == "wet_glare":
        cx, cy = rng.randint(70, w - 70), rng.randint(70, h - 70)
        overlay = img.copy()
        cv2.ellipse(overlay, (cx, cy), (rng.randint(36, 62), rng.randint(18, 32)), rng.randint(-20, 20), 0, 360, (128, 134, 140), -1)
        cv2.addWeighted(overlay, 0.32, img, 0.68, 0, img)


def _apply_camera_perturbations(img: np.ndarray, rng: random.Random) -> np.ndarray:
    if rng.random() < 0.25:
        img = cv2.GaussianBlur(img, (3, 3), 0.7)
    alpha = rng.uniform(0.88, 1.12)
    beta = rng.uniform(-12.0, 12.0)
    return np.clip(img.astype(np.float32) * alpha + beta, 0, 255).astype(np.uint8)


def _render_single_sample(
    sample_type: str,
    rng: random.Random,
    np_rng: np.random.Generator,
) -> tuple[np.ndarray, list[tuple[int, float, float, float, float]]]:
    img = _noisy_pavement_background(rng, np_rng, IMAGE_SIZE)
    boxes: list[tuple[int, float, float, float, float]] = []

    if sample_type == "negative":
        _draw_hard_negative_distractor(img, rng)
        return _apply_camera_perturbations(img, rng), boxes

    count = 2 if rng.random() < 0.22 else 1
    centers = [(IMAGE_SIZE // 2 + rng.randint(-35, 35), IMAGE_SIZE // 2 + rng.randint(-35, 35))]
    if count == 2:
        centers = [
            (rng.randint(68, 130), rng.randint(72, 240)),
            (rng.randint(190, 252), rng.randint(72, 240)),
        ]

    for idx, (cx, cy) in enumerate(centers):
        cls_choice = (
            sample_type
            if idx == 0
            else rng.choice(["pothole", "garbage_accumulation", "infrastructure_damage"])
        )
        rx = rng.randint(32, 54)
        ry = rng.randint(28, 50)
        if cls_choice == "pothole":
            bx, by, bw, bh = _draw_pothole(img, rng, np_rng, cx, cy, rx, ry)
            boxes.append((0, bx, by, bw, bh))
        elif cls_choice == "garbage_accumulation":
            bx, by, bw, bh = _draw_garbage_pile(img, rng, np_rng, cx, cy, rx + 6, ry + 4)
            boxes.append((1, bx, by, bw, bh))
        else:
            bx, by, bw, bh = _draw_infrastructure_damage(img, rng, np_rng, cx, cy, rx + 4, ry)
            boxes.append((2, bx, by, bw, bh))

    return _apply_camera_perturbations(img, rng), boxes


def build_yolo_dataset_on_disk(
    output_dir: Path,
    seed: int = 42,
    train_count: int = 144,
    val_count: int = 48,
) -> dict[str, Any]:
    """Writes reproducible YOLO format dataset (images + labels + dataset.yaml)."""
    rng = random.Random(seed)
    np_rng = np.random.default_rng(seed)

    splits = {"train": train_count, "val": val_count}
    distribution: dict[str, dict[str, int]] = {"train": {}, "val": {}}
    val_manifest: list[dict[str, Any]] = []

    for split_name, total in splits.items():
        img_dir = output_dir / "images" / split_name
        lbl_dir = output_dir / "labels" / split_name
        img_dir.mkdir(parents=True, exist_ok=True)
        lbl_dir.mkdir(parents=True, exist_ok=True)

        # Balanced composition: 25% pothole, 25% garbage, 25% damage, 25% negative/hard-negative
        types = ["pothole", "garbage_accumulation", "infrastructure_damage", "negative"]
        schedule = [types[i % len(types)] for i in range(total)]
        rng.shuffle(schedule)

        counts: dict[str, int] = {t: 0 for t in types}
        for idx, s_type in enumerate(schedule):
            counts[s_type] += 1
            img, boxes = _render_single_sample(s_type, rng, np_rng)
            stem = f"{split_name}_{idx:04d}_{s_type[:4]}"
            img_path = img_dir / f"{stem}.jpg"
            lbl_path = lbl_dir / f"{stem}.txt"

            cv2.imwrite(str(img_path), img, [int(cv2.IMWRITE_JPEG_QUALITY), 90])
            label_lines = [
                f"{cls_id} {xc:.6f} {yc:.6f} {bw:.6f} {bh:.6f}"
                for cls_id, xc, yc, bw, bh in boxes
            ]
            lbl_path.write_text("\n".join(label_lines) + ("\n" if label_lines else ""), encoding="utf-8")

            if split_name == "val":
                val_manifest.append(
                    {
                        "imagePath": str(img_path),
                        "sampleType": s_type,
                        "isNegative": s_type == "negative",
                        "groundTruthBoxes": [
                            {
                                "classId": cls_id,
                                "className": CLASS_NAMES[cls_id],
                                "bbox": [xc, yc, bw, bh],
                            }
                            for cls_id, xc, yc, bw, bh in boxes
                        ],
                    }
                )
        distribution[split_name] = counts

    yaml_path = output_dir / "dataset.yaml"
    yaml_content = "\n".join(
        [
            f"path: {output_dir.resolve()}",
            "train: images/train",
            "val: images/val",
            f"nc: {len(CLASS_NAMES)}",
            "names:",
            *[f"  {idx}: {name}" for idx, name in enumerate(CLASS_NAMES)],
            "",
        ]
    )
    yaml_path.write_text(yaml_content, encoding="utf-8")

    return {
        "isSynthetic": IS_SYNTHETIC,
        "datasetName": DATASET_NAME,
        "datasetYaml": str(yaml_path),
        "classNames": CLASS_NAMES,
        "imageSize": IMAGE_SIZE,
        "distribution": distribution,
        "valManifest": val_manifest,
    }
