"""Unified Inference Engine for Module 1 (Category, Priority, Language, Summary, XAI)."""

from __future__ import annotations

import os
import resource
import time
from pathlib import Path
from typing import Any

import joblib
import numpy as np

from app.explainer import build_human_explanation, extract_linear_contributions
from app.language import detect_language, normalize_civic_text
from app.priority_rules import extract_priority_signals, fuse_priority_prediction
from app.summarizer import summarize_complaint

DEFAULT_ARTIFACT_PATH = Path(__file__).resolve().parent.parent / "artifacts" / "civic_triage_bundle.joblib"


class CivicTriageEngine:
    """CPU-lightweight (<250MB RSS) Scikit-learn + Rules + Linear SHAP civic triage predictor."""

    def __init__(self, artifact_path: str | Path | None = None) -> None:
        self.artifact_path = Path(artifact_path or os.environ.get("ML_ARTIFACT_PATH", DEFAULT_ARTIFACT_PATH))
        self.bundle: dict[str, Any] | None = None
        if self.artifact_path.exists():
            self.load()

    def load(self) -> None:
        self.bundle = joblib.load(self.artifact_path)

    @property
    def is_loaded(self) -> bool:
        return self.bundle is not None

    @property
    def model_version(self) -> str:
        if not self.bundle:
            return "unloaded"
        return str(self.bundle.get("model_version", "m1-tfidf-logreg-v1"))

    @property
    def model_name(self) -> str:
        if not self.bundle:
            return "unloaded"
        return str(self.bundle.get("category_model_name", "TF-IDF + LogisticRegression"))

    @staticmethod
    def get_rss_mb() -> float:
        # ru_maxrss on Linux is in KiB
        kb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(kb / 1024.0, 2)

    def predict(
        self,
        title: str,
        description: str,
        language_hint: str | None = None,
    ) -> dict[str, Any]:
        if not self.bundle:
            raise RuntimeError(f"ML model bundle not loaded at {self.artifact_path}")

        start_ns = time.perf_counter_ns()
        raw_text = f"{(title or '').strip()}. {(description or '').strip()}".strip(" .")
        lang_info = detect_language(raw_text, language_hint)
        normalized = normalize_civic_text(raw_text)

        cat_vectorizer = self.bundle["category_vectorizer"]
        cat_classifier = self.bundle["category_classifier"]
        cat_explainer_clf = self.bundle["category_explainer_clf"]
        cat_feature_means = self.bundle.get("category_feature_means")
        cat_feature_names = np.asarray(cat_vectorizer.get_feature_names_out())
        cat_classes = list(cat_classifier.classes_)

        X_cat = cat_vectorizer.transform([normalized])
        cat_probs = cat_classifier.predict_proba(X_cat)[0]
        sorted_idx = np.argsort(cat_probs)[::-1]

        best_idx = int(sorted_idx[0])
        predicted_category = str(cat_classes[best_idx])
        raw_cat_conf = float(cat_probs[best_idx])
        runner_up_cat = str(cat_classes[int(sorted_idx[1])]) if len(sorted_idx) > 1 else None
        runner_up_conf = float(cat_probs[int(sorted_idx[1])]) if len(sorted_idx) > 1 else None

        # Department maps 1-to-1 with trained taxonomy categories; caller maps dynamically to live DB IDs
        cat_to_dept: dict[str, str] = self.bundle["category_to_department"]
        predicted_department = cat_to_dept.get(predicted_category, predicted_category)

        # Priority prediction fused with deterministic hazard signals
        prio_vectorizer = self.bundle["priority_vectorizer"]
        prio_classifier = self.bundle["priority_classifier"]
        X_prio = prio_vectorizer.transform([normalized])
        prio_probs_arr = prio_classifier.predict_proba(X_prio)[0]
        prio_classes = list(prio_classifier.classes_)
        prio_proba_map = {str(cls): float(prob) for cls, prob in zip(prio_classes, prio_probs_arr)}
        ml_priority = str(prio_classes[int(np.argmax(prio_probs_arr))])

        signals = extract_priority_signals(raw_text, normalized)
        final_priority, prio_conf, priority_reasons = fuse_priority_prediction(
            ml_priority=ml_priority,
            ml_proba=prio_proba_map,
            signals=signals,
        )

        # Explainable AI: Linear SHAP contributions from LogisticRegression explanation head
        expl_classes = list(cat_explainer_clf.classes_)
        expl_class_idx = (
            expl_classes.index(predicted_category)
            if predicted_category in expl_classes
            else 0
        )
        class_coef = cat_explainer_clf.coef_[expl_class_idx]
        top_features = extract_linear_contributions(
            text_vector=X_cat,
            feature_names=cat_feature_names,
            class_coef=class_coef,
            feature_means=cat_feature_means,
            raw_text=normalized,
            top_k=8,
        )

        summary = summarize_complaint(
            title=title,
            description=description,
            category_name=predicted_category,
            department_name=predicted_department,
            priority=final_priority,
            language_info=lang_info,
            priority_signals=signals,
        )

        explanation = build_human_explanation(
            predicted_category=predicted_category,
            predicted_department=predicted_department,
            category_confidence=raw_cat_conf,
            runner_up_category=runner_up_cat,
            runner_up_confidence=runner_up_conf,
            top_features=top_features,
            priority=final_priority,
            priority_reasons=priority_reasons,
            priority_signals=signals,
        )

        # Needs human triage verification when confidence is moderate/low or close runner-up margin
        margin = raw_cat_conf - (runner_up_conf or 0.0)
        needs_manual_triage = raw_cat_conf < 0.48
        needs_dept_confirmation = (not needs_manual_triage) and (raw_cat_conf < 0.72 or margin < 0.15)

        elapsed_ms = max(1, int(round((time.perf_counter_ns() - start_ns) / 1_000_000)))

        return {
            "categoryName": predicted_category,
            "departmentName": predicted_department,
            "priority": final_priority,
            "confidenceScore": round(raw_cat_conf, 4),
            "priorityConfidence": prio_conf,
            "needsManualTriage": needs_manual_triage,
            "needsDepartmentConfirmation": needs_dept_confirmation,
            "detectedLanguage": {
                "code": lang_info.iso_code,
                "label": lang_info.label,
                "script": lang_info.script,
                "isCodeMixed": lang_info.is_code_mixed,
                "confidence": lang_info.confidence,
                "matchedMarkers": lang_info.matched_markers,
            },
            "summary": summary,
            "explanation": explanation,
            "categoryProbabilities": {
                str(cls): round(float(prob), 4)
                for cls, prob in sorted(zip(cat_classes, cat_probs), key=lambda x: x[1], reverse=True)
            },
            "model": {
                "name": self.model_name,
                "version": self.model_version,
                "provider": "python-ml",
                "inferenceMs": elapsed_ms,
            },
        }
