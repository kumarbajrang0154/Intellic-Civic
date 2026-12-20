"""
Training & Evaluation Pipeline for IntelliCivic Module 1 (Advanced AI Complaint Intelligence).

Trains and compares lightweight CPU Scikit-learn pipelines:
  Category Classifiers:
    1. TF-IDF (word 1-2 + char_wb 3-5) + LogisticRegression (multinomial, balanced)
    2. TF-IDF (word 1-2 + char_wb 3-5) + Calibrated LinearSVC
    3. TF-IDF (word 1-2 + char_wb 3-5) + ComplementNB
  Priority Classifiers:
    1. TF-IDF (word 1-2 + char_wb 3-5) + LogisticRegression
    2. TF-IDF (word 1-2 + char_wb 3-5) + Calibrated LinearSVC

Also validates exact Linear SHAP parity using `shap.LinearExplainer` and benchmarks
CPU inference latency and independent holdout challenge cases.
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import shap
from sklearn.calibration import CalibratedClassifierCV
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    precision_recall_fscore_support,
)
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.naive_bayes import ComplementNB
from sklearn.pipeline import FeatureUnion
from sklearn.svm import LinearSVC

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.language import detect_language, normalize_civic_text
from app.predictor import CivicTriageEngine
from app.priority_rules import extract_priority_signals, fuse_priority_prediction
from data.civic_dataset import (
    CATEGORY_TO_DEPARTMENT,
    CHALLENGE_HOLDOUT_CASES,
    CivicSample,
    build_benchmark_dataset,
)

ARTIFACT_DIR = ROOT / "artifacts"
BUNDLE_PATH = ARTIFACT_DIR / "civic_triage_bundle.joblib"
REPORT_PATH = ARTIFACT_DIR / "evaluation_report.json"
MODEL_VERSION = "m1-sklearn-tfidf-v1.0.0"


def make_vectorizer() -> FeatureUnion:
    word_vec = TfidfVectorizer(
        analyzer="word",
        ngram_range=(1, 2),
        min_df=1,
        max_df=0.95,
        sublinear_tf=True,
        token_pattern=r"(?u)\b[\w\u0900-\u097F\u0B80-\u0BFF]{2,}\b",
    )
    char_vec = TfidfVectorizer(
        analyzer="char_wb",
        ngram_range=(3, 5),
        min_df=2,
        max_df=0.95,
        sublinear_tf=True,
    )
    return FeatureUnion([("word", word_vec), ("char", char_vec)])


def evaluate_classifier(
    name: str,
    clf_factory,
    X_train_text: list[str],
    y_train: list[str],
    X_test_text: list[str],
    y_test: list[str],
    labels: list[str],
) -> tuple[dict[str, Any], TfidfVectorizer, Any]:
    vec = make_vectorizer()
    X_train = vec.fit_transform(X_train_text)
    X_test = vec.transform(X_test_text)

    clf = clf_factory()
    t0 = time.perf_counter()
    clf.fit(X_train, y_train)
    train_ms = (time.perf_counter() - t0) * 1000.0

    # 5-fold stratified CV on training partition only
    cv_vec = make_vectorizer()
    X_cv = cv_vec.fit_transform(X_train_text)
    skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    cv_scores = cross_val_score(clf_factory(), X_cv, y_train, cv=skf, scoring="f1_macro")

    # Single-item inference latency measurement across holdout test set
    latencies_ms: list[float] = []
    preds: list[str] = []
    for text in X_test_text:
        ti = time.perf_counter_ns()
        xi = vec.transform([text])
        pred = clf.predict(xi)[0]
        latencies_ms.append((time.perf_counter_ns() - ti) / 1_000_000.0)
        preds.append(str(pred))

    acc = float(accuracy_score(y_test, preds))
    p_macro, r_macro, f1_macro, _ = precision_recall_fscore_support(
        y_test, preds, labels=labels, average="macro", zero_division=0
    )
    p_weighted, r_weighted, f1_weighted, _ = precision_recall_fscore_support(
        y_test, preds, labels=labels, average="weighted", zero_division=0
    )
    cm = confusion_matrix(y_test, preds, labels=labels).tolist()
    per_class = classification_report(y_test, preds, labels=labels, output_dict=True, zero_division=0)

    metrics = {
        "modelName": name,
        "trainTimeMs": round(train_ms, 2),
        "cv5MacroF1Mean": round(float(np.mean(cv_scores)), 4),
        "cv5MacroF1Std": round(float(np.std(cv_scores)), 4),
        "testAccuracy": round(acc, 4),
        "macroPrecision": round(float(p_macro), 4),
        "macroRecall": round(float(r_macro), 4),
        "macroF1": round(float(f1_macro), 4),
        "weightedPrecision": round(float(p_weighted), 4),
        "weightedRecall": round(float(r_weighted), 4),
        "weightedF1": round(float(f1_weighted), 4),
        "p50InferenceMs": round(float(np.percentile(latencies_ms, 50)), 3),
        "p95InferenceMs": round(float(np.percentile(latencies_ms, 95)), 3),
        "labels": labels,
        "confusionMatrix": cm,
        "perClass": {
            lbl: {
                "precision": round(float(per_class[lbl]["precision"]), 4),
                "recall": round(float(per_class[lbl]["recall"]), 4),
                "f1": round(float(per_class[lbl]["f1-score"]), 4),
                "support": int(per_class[lbl]["support"]),
            }
            for lbl in labels
        },
    }
    return metrics, vec, clf


def run_training_and_evaluation() -> dict[str, Any]:
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    samples: list[CivicSample] = build_benchmark_dataset()

    texts = [normalize_civic_text(s.full_text) for s in samples]
    categories = [s.category for s in samples]
    priorities = [s.priority for s in samples]
    styles = [s.style for s in samples]

    # Stratify split by category + language style where possible
    idx_all = np.arange(len(samples))
    train_idx, test_idx = train_test_split(
        idx_all, test_size=0.20, random_state=42, stratify=categories
    )

    X_train_text = [texts[i] for i in train_idx]
    X_test_text = [texts[i] for i in test_idx]
    y_cat_train = [categories[i] for i in train_idx]
    y_cat_test = [categories[i] for i in test_idx]
    y_prio_train = [priorities[i] for i in train_idx]
    y_prio_test = [priorities[i] for i in test_idx]

    cat_labels = sorted(list(set(categories)))
    prio_labels = ["LOW", "MEDIUM", "HIGH", "CRITICAL"]

    cat_candidates = [
        (
            "TF-IDF (Word+Char) + LogisticRegression",
            lambda: LogisticRegression(max_iter=1000, alpha=0.4, class_weight="balanced", random_state=42),
        ),
        (
            "TF-IDF (Word+Char) + Calibrated LinearSVC",
            lambda: CalibratedClassifierCV(
                LinearSVC(C=1.0, class_weight="balanced", random_state=42), cv=3, method="sigmoid"
            ),
        ),
        (
            "TF-IDF (Word+Char) + Calibrated ComplementNB",
            lambda: CalibratedClassifierCV(ComplementNB(alpha=0.5), cv=3, method="sigmoid"),
        ),
    ]

    cat_results: list[dict[str, Any]] = []
    best_cat_bundle: tuple[dict[str, Any], FeatureUnion, Any] | None = None

    for name, factory in cat_candidates:
        metrics, vec, clf = evaluate_classifier(
            name, factory, X_train_text, y_cat_train, X_test_text, y_cat_test, cat_labels
        )
        cat_results.append(metrics)
        if best_cat_bundle is None or metrics["macroF1"] > best_cat_bundle[0]["macroF1"]:
            best_cat_bundle = (metrics, vec, clf)

    prio_candidates = [
        (
            "TF-IDF (Word+Char) + LogisticRegression (ML only)",
            lambda: LogisticRegression(max_iter=1000, alpha=0.5, class_weight="balanced", random_state=42),
        ),
        (
            "TF-IDF (Word+Char) + Calibrated LinearSVC (ML only)",
            lambda: CalibratedClassifierCV(
                LinearSVC(C=1.0, class_weight="balanced", random_state=42), cv=3, method="sigmoid"
            ),
        ),
    ]
    prio_results: list[dict[str, Any]] = []
    best_prio_bundle: tuple[dict[str, Any], FeatureUnion, Any] | None = None

    for name, factory in prio_candidates:
        metrics, vec, clf = evaluate_classifier(
            name, factory, X_train_text, y_prio_train, X_test_text, y_prio_test, prio_labels
        )
        prio_results.append(metrics)
        if best_prio_bundle is None or metrics["macroF1"] > best_prio_bundle[0]["macroF1"]:
            best_prio_bundle = (metrics, vec, clf)

    # Evaluate hybrid ML + Deterministic Priority Rules on the same holdout test partition
    assert best_prio_bundle is not None
    prio_vec_best, prio_clf_best = best_prio_bundle[1], best_prio_bundle[2]
    hybrid_prio_preds: list[str] = []
    for raw_idx in test_idx:
        sample = samples[raw_idx]
        norm = normalize_civic_text(sample.full_text)
        X_p = prio_vec_best.transform([norm])
        probs = prio_clf_best.predict_proba(X_p)[0]
        classes = list(prio_clf_best.classes_)
        proba_map = {str(c): float(p) for c, p in zip(classes, probs)}
        ml_p = str(classes[int(np.argmax(probs))])
        sigs = extract_priority_signals(sample.full_text, norm)
        fused_p, _, _ = fuse_priority_prediction(ml_p, proba_map, sigs)
        hybrid_prio_preds.append(fused_p)

    hp_acc = float(accuracy_score(y_prio_test, hybrid_prio_preds))
    hp_p, hp_r, hp_f1, _ = precision_recall_fscore_support(
        y_prio_test, hybrid_prio_preds, labels=prio_labels, average="macro", zero_division=0
    )
    hybrid_prio_metrics = {
        "modelName": f"{best_prio_bundle[0]['modelName']} + Deterministic Priority Signals",
        "testAccuracy": round(hp_acc, 4),
        "macroPrecision": round(float(hp_p), 4),
        "macroRecall": round(float(hp_r), 4),
        "macroF1": round(float(hp_f1), 4),
        "labels": prio_labels,
        "confusionMatrix": confusion_matrix(y_prio_test, hybrid_prio_preds, labels=prio_labels).tolist(),
    }

    # Refit winning pipelines cleanly on full curated dataset for production runtime artifact,
    # keeping holdout CHALLENGE_HOLDOUT_CASES completely external.
    assert best_cat_bundle is not None
    winner_cat_name = best_cat_bundle[0]["modelName"]
    winner_prio_name = best_prio_bundle[0]["modelName"]

    cat_factory = dict(cat_candidates)[winner_cat_name]
    prio_factory = dict(prio_candidates)[winner_prio_name]

    full_cat_vec = make_vectorizer()
    X_full_cat = full_cat_vec.fit_transform(texts)
    full_cat_clf = cat_factory().fit(X_full_cat, categories)

    # Always maintain fitted LogisticRegression explainer head over the same vocabulary for exact Linear SHAP
    if winner_cat_name == "TF-IDF (Word+Char) + LogisticRegression":
        full_explainer_clf = full_cat_clf
    else:
        full_explainer_clf = LogisticRegression(
            max_iter=1000, alpha=0.4, class_weight="balanced", random_state=42
        ).fit(X_full_cat, categories)

    feature_means = np.asarray(X_full_cat.mean(axis=0)).ravel()

    # Validate exact Linear SHAP numerical equivalence against exact empirical background mean
    bg_centroid = feature_means.reshape(1, -1)
    shap_explainer = shap.LinearExplainer(
        full_explainer_clf, bg_centroid, feature_perturbation="interventional"
    )
    sample_dense = X_full_cat[:1].toarray()
    shap_vals = shap_explainer.shap_values(sample_dense)
    pred_cls_idx = list(full_explainer_clf.classes_).index(full_explainer_clf.predict(X_full_cat[:1])[0])
    # shap outputs (n_samples, n_features, n_classes) or list[n_classes](n_samples, n_features)
    if isinstance(shap_vals, list):
        shap_row = np.asarray(shap_vals[pred_cls_idx])[0]
    elif shap_vals.ndim == 3:
        shap_row = np.asarray(shap_vals[0, :, pred_cls_idx])
    else:
        shap_row = np.asarray(shap_vals[0])
    analytic_row = full_explainer_clf.coef_[pred_cls_idx] * (sample_dense[0] - feature_means)
    shap_max_diff = float(np.max(np.abs(shap_row - analytic_row)))

    full_prio_vec = make_vectorizer()
    X_full_prio = full_prio_vec.fit_transform(texts)
    full_prio_clf = prio_factory().fit(X_full_prio, priorities)

    bundle = {
        "model_version": MODEL_VERSION,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "category_model_name": winner_cat_name,
        "priority_model_name": f"{winner_prio_name} + Rules",
        "category_vectorizer": full_cat_vec,
        "category_classifier": full_cat_clf,
        "category_explainer_clf": full_explainer_clf,
        "category_feature_means": feature_means,
        "priority_vectorizer": full_prio_vec,
        "priority_classifier": full_prio_clf,
        "category_to_department": CATEGORY_TO_DEPARTMENT,
    }
    joblib.dump(bundle, BUNDLE_PATH, compress=3)
    bundle_size_kb = round(BUNDLE_PATH.stat().st_size / 1024.0, 2)

    # Evaluate completely unseen CHALLENGE_HOLDOUT_CASES via CivicTriageEngine
    engine = CivicTriageEngine(BUNDLE_PATH)
    challenge_results: list[dict[str, Any]] = []
    for case in CHALLENGE_HOLDOUT_CASES:
        pred = engine.predict(case["title"], case["description"])
        challenge_results.append(
            {
                "title": case["title"],
                "description": case["description"],
                "expectedCategory": case["expected_category"],
                "predictedCategory": pred["categoryName"],
                "categoryCorrect": pred["categoryName"] == case["expected_category"],
                "expectedPriority": case["expected_priority"],
                "predictedPriority": pred["priority"],
                "priorityCorrect": pred["priority"] == case["expected_priority"],
                "expectedLanguage": case["expected_language"],
                "detectedLanguage": pred["detectedLanguage"]["code"],
                "languageLabel": pred["detectedLanguage"]["label"],
                "languageCorrect": pred["detectedLanguage"]["code"] == case["expected_language"],
                "confidenceScore": pred["confidenceScore"],
                "summary": pred["summary"],
                "inferenceMs": pred["model"]["inferenceMs"],
                "reasoning": pred["explanation"]["reasoning"],
            }
        )

    lang_breakdown = {}
    for st in sorted(set(styles)):
        lang_breakdown[st] = sum(1 for x in styles if x == st)

    report = {
        "modelVersion": MODEL_VERSION,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "datasetDisclosure": {
            "source": "Synthetic & domain-authored multilingual benchmark (ml-service/data/civic_dataset.py)",
            "isSynthetic": True,
            "totalSamples": len(samples),
            "trainSamples": len(train_idx),
            "testSamples": len(test_idx),
            "externalChallengeCases": len(CHALLENGE_HOLDOUT_CASES),
            "styleCounts": lang_breakdown,
            "categoryCounts": {c: categories.count(c) for c in cat_labels},
            "priorityCounts": {p: priorities.count(p) for p in prio_labels},
        },
        "selectedModels": {
            "categoryClassifier": winner_cat_name,
            "priorityClassifier": f"{winner_prio_name} + Deterministic Hazard Rules",
            "artifactSizeKb": bundle_size_kb,
            "processRssMb": engine.get_rss_mb(),
            "shapLinearParityMaxAbsDiff": round(shap_max_diff, 8),
        },
        "categoryModelComparison": cat_results,
        "priorityModelComparison": prio_results,
        "hybridPriorityEvaluation": hybrid_prio_metrics,
        "challengeHoldoutEvaluation": challenge_results,
        "knownLimitations": [
            "Trained on synthetic multilingual civic scenarios rather than historical municipal complaint archives; metrics will shift on unseen local slang or regional dialects.",
            "TfidfVectorizer vocabulary relies on domain-authored Hinglish/Hindi/Tamil normalization glossary for zero-API cross-lingual transfer when Gemini/Groq translation is unavailable.",
            "Small dataset size (~17-26 samples per category) creates variance across rare priority classes (`LOW`/`CRITICAL`) without rule-based hazard signals.",
        ],
    }

    REPORT_PATH.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return report


if __name__ == "__main__":
    rep = run_training_and_evaluation()
    print(f"Bundle saved: {BUNDLE_PATH} ({rep['selectedModels']['artifactSizeKb']} KB)")
    print(f"RSS Memory: {rep['selectedModels']['processRssMb']} MB")
    print(f"SHAP LinearParity max_abs_diff: {rep['selectedModels']['shapLinearParityMaxAbsDiff']}")
    print("\n--- CATEGORY MODEL COMPARISON ---")
    for m in rep["categoryModelComparison"]:
        print(
            f"{m['modelName']}: Acc={m['testAccuracy']:.4f}, MacroF1={m['macroF1']:.4f}, "
            f"CV5_F1={m['cv5MacroF1Mean']:.4f}±{m['cv5MacroF1Std']:.4f}, P95={m['p95InferenceMs']}ms"
        )
    print("\n--- PRIORITY EVALUATION ---")
    for m in rep["priorityModelComparison"]:
        print(f"{m['modelName']}: Acc={m['testAccuracy']:.4f}, MacroF1={m['macroF1']:.4f}")
    hp = rep["hybridPriorityEvaluation"]
    print(f"{hp['modelName']}: Acc={hp['testAccuracy']:.4f}, MacroF1={hp['macroF1']:.4f}")
    print("\n--- CHALLENGE HOLDOUT CASES ---")
    for c in rep["challengeHoldoutEvaluation"]:
        print(
            f"[{c['title']}] Cat={c['predictedCategory']} (ok={c['categoryCorrect']}) | "
            f"Prio={c['predictedPriority']} (ok={c['priorityCorrect']}) | "
            f"Lang={c['detectedLanguage']} ({c['languageLabel']}, ok={c['languageCorrect']}) | "
            f"Conf={c['confidenceScore']} | {c['inferenceMs']}ms"
        )
