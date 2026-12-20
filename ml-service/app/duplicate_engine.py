"""Semantic & Multi-Signal Duplicate Detection + Clustering Engine (Module 2)."""

from __future__ import annotations

import math
import os
import re
import resource
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from app.language import normalize_civic_text

DEFAULT_EMBEDDING_MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"
LOCAL_MODEL_DIR = Path(__file__).resolve().parent.parent / "artifacts" / "models" / "all-MiniLM-L6-v2"

EARTH_RADIUS_METERS = 6_371_000.0
DEFAULT_MAX_GEO_METERS = 1000.0
DEFAULT_HALF_LIFE_DAYS = 14.0
DEFAULT_MAX_TEMPORAL_DAYS = 45.0
MIN_TEXT_GATE = 0.24
DUPLICATE_ENGINE_VERSION = "m2-semantic-multifactor-v1.0.0"

ScoringMode = Literal[
    "text_only",
    "text_category",
    "text_category_geo",
    "text_category_geo_time",
]

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by",
    "can", "could", "did", "do", "does", "for", "from", "had", "has", "have",
    "here", "how", "in", "into", "is", "it", "its", "may", "might", "my",
    "near", "no", "not", "of", "on", "or", "our", "out", "over", "please",
    "so", "some", "such", "than", "that", "the", "their", "them", "then",
    "there", "these", "this", "those", "to", "too", "under", "up", "very",
    "was", "we", "were", "what", "when", "where", "which", "who", "will",
    "with", "would", "you", "your",
}


def haversine_distance_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance in meters."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    return EARTH_RADIUS_METERS * (2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a))))


def parse_iso_timestamp(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            iso = value.strip().replace("Z", "+00:00")
            dt = datetime.fromisoformat(iso)
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None
    return None


def compute_jaccard_similarity(text_a: str, text_b: str) -> float:
    tokens_a = {
        t for t in re.findall(r"[a-z0-9]+", (text_a or "").lower())
        if len(t) >= 2 and t not in STOPWORDS
    }
    tokens_b = {
        t for t in re.findall(r"[a-z0-9]+", (text_b or "").lower())
        if len(t) >= 2 and t not in STOPWORDS
    }
    if not tokens_a or not tokens_b:
        return 0.0
    inter = len(tokens_a & tokens_b)
    union = len(tokens_a | tokens_b)
    return inter / union if union else 0.0


def compute_tfidf_cosine_matrix(texts: list[str]) -> np.ndarray:
    """Compute pairwise normalized TF-IDF cosine matrix on canonically normalized texts."""
    if len(texts) < 2:
        return np.ones((len(texts), len(texts)), dtype=float)
    vec = TfidfVectorizer(
        ngram_range=(1, 2),
        sublinear_tf=True,
        min_df=1,
        max_features=8000,
    )
    mat = vec.fit_transform(texts)
    sim = cosine_similarity(mat)
    return np.clip(sim, 0.0, 1.0)


def compute_geo_score(
    distance_meters: float | None,
    max_distance_meters: float = DEFAULT_MAX_GEO_METERS,
) -> float | None:
    if distance_meters is None:
        return None
    if max_distance_meters <= 0:
        return 0.0
    if distance_meters > max_distance_meters:
        return 0.0
    # Smooth Gaussian spatial kernel tuned so ~100m -> ~0.92, ~350m -> ~0.37, >max -> 0.0
    scale = max(120.0, 0.35 * max_distance_meters)
    return round(float(math.exp(-((distance_meters / scale) ** 2))), 4)


def compute_temporal_score(
    ts_a: datetime | None,
    ts_b: datetime | None,
    half_life_days: float = DEFAULT_HALF_LIFE_DAYS,
    max_temporal_days: float = DEFAULT_MAX_TEMPORAL_DAYS,
) -> tuple[float | None, float | None]:
    if ts_a is None or ts_b is None:
        return None, None
    hours_apart = abs((ts_a - ts_b).total_seconds()) / 3600.0
    days_apart = hours_apart / 24.0
    if days_apart > max_temporal_days:
        return 0.0, round(hours_apart, 2)
    decay = math.exp(-math.log(2.0) * (days_apart / max(half_life_days, 1.0)))
    return round(float(max(0.0, min(1.0, decay))), 4), round(hours_apart, 2)


class SemanticDuplicateEngine:
    """Lazy-loaded CPU Sentence-Transformer + TF-IDF + Multi-Signal Duplicate Scorer."""

    def __init__(self, model_name: str | None = None) -> None:
        self.requested_model_name = model_name or os.environ.get("ML_EMBEDDING_MODEL", DEFAULT_EMBEDDING_MODEL_NAME)
        self._lock = threading.Lock()
        self._st_model: Any = None
        self._load_attempted = False
        self._load_error: str | None = None
        self._backend_label: str = "tfidf-normalized-fallback"
        self._emb_cache: OrderedDict[str, np.ndarray] = OrderedDict()
        self._max_cache_size = 512

    @property
    def backend_label(self) -> str:
        return self._backend_label

    @property
    def is_sentence_transformer_loaded(self) -> bool:
        return self._st_model is not None

    @staticmethod
    def get_rss_mb() -> float:
        kb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(kb / 1024.0, 2)

    def ensure_embedder(self, allow_remote_download: bool = False) -> bool:
        """Lazily load Sentence-Transformer model cleanly within host memory budget."""
        if self._st_model is not None:
            return True
        if self._load_attempted and not allow_remote_download:
            return False

        with self._lock:
            if self._st_model is not None:
                return True
            if self._load_attempted and not allow_remote_download:
                return False
            self._load_attempted = True

            try:
                from sentence_transformers import SentenceTransformer

                if LOCAL_MODEL_DIR.exists() and (LOCAL_MODEL_DIR / "modules.json").exists():
                    self._st_model = SentenceTransformer(
                        str(LOCAL_MODEL_DIR),
                        device="cpu",
                        local_files_only=True,
                    )
                    self._backend_label = "sentence-transformer:all-MiniLM-L6-v2(local)"
                    self._load_error = None
                    return True

                # Try HF local cache first, optionally remote if allowed
                try:
                    self._st_model = SentenceTransformer(
                        self.requested_model_name,
                        device="cpu",
                        local_files_only=True,
                    )
                    self._backend_label = f"sentence-transformer:{self.requested_model_name.split('/')[-1]}(cache)"
                    self._load_error = None
                    return True
                except Exception:
                    if not allow_remote_download:
                        self._load_error = "Local embedding weights not cached; using normalized TF-IDF semantic fallback."
                        return False

                self._st_model = SentenceTransformer(self.requested_model_name, device="cpu")
                LOCAL_MODEL_DIR.parent.mkdir(parents=True, exist_ok=True)
                self._st_model.save(str(LOCAL_MODEL_DIR))
                self._backend_label = f"sentence-transformer:{self.requested_model_name.split('/')[-1]}(local)"
                self._load_error = None
                return True
            except Exception as exc:
                self._load_error = str(exc)
                self._backend_label = "tfidf-normalized-fallback"
                return False

    def encode_texts(self, normalized_texts: list[str], allow_remote_download: bool = False) -> tuple[np.ndarray | None, str]:
        """Return L2-normalized embedding matrix (N, D) using LRU cache + SentenceTransformer."""
        if not normalized_texts:
            return None, self._backend_label

        if not self.ensure_embedder(allow_remote_download=allow_remote_download):
            return None, "tfidf-normalized-fallback"

        missing_indices: list[int] = []
        missing_texts: list[str] = []
        vectors: list[np.ndarray | None] = [None] * len(normalized_texts)

        for idx, txt in enumerate(normalized_texts):
            cached = self._emb_cache.get(txt)
            if cached is not None:
                self._emb_cache.move_to_end(txt)
                vectors[idx] = cached
            else:
                missing_indices.append(idx)
                missing_texts.append(txt)

        if missing_texts:
            encoded = self._st_model.encode(
                missing_texts,
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
                batch_size=32,
            )
            for idx, vec in zip(missing_indices, encoded):
                arr = np.asarray(vec, dtype=np.float32)
                key = normalized_texts[idx]
                self._emb_cache[key] = arr
                if len(self._emb_cache) > self._max_cache_size:
                    self._emb_cache.popitem(last=False)
                vectors[idx] = arr

        mat = np.vstack([v for v in vectors if v is not None])
        return mat, self._backend_label

    @staticmethod
    def build_normalized_complaint_text(title: str, description: str) -> str:
        raw = f"{(title or '').strip()}. {(description or '').strip()}".strip(" .")
        return normalize_civic_text(raw)

    def score_query_against_candidates(
        self,
        query: dict[str, Any],
        candidates: list[dict[str, Any]],
        *,
        mode: ScoringMode = "text_category_geo_time",
        threshold: float = 0.48,
        limit: int = 10,
        max_distance_meters: float = DEFAULT_MAX_GEO_METERS,
        max_temporal_days: float = DEFAULT_MAX_TEMPORAL_DAYS,
        backend_override: Literal["auto", "tfidf", "jaccard"] = "auto",
    ) -> dict[str, Any]:
        """Rank candidate complaints for similarity and group strong matches into clusters."""
        start_ns = time.perf_counter_ns()

        if not candidates:
            return {
                "ok": True,
                "modelVersion": DUPLICATE_ENGINE_VERSION,
                "semanticBackend": self._backend_label,
                "mode": mode,
                "inferenceMs": 0,
                "matches": [],
                "clusters": [],
            }

        query_raw = f"{query.get('title', '')} {query.get('description', '')}".strip()
        query_norm = self.build_normalized_complaint_text(
            str(query.get("title", "")),
            str(query.get("description", "")),
        )

        cand_raw_texts = [f"{c.get('title', '')} {c.get('description', '')}".strip() for c in candidates]
        cand_norm_texts = [
            self.build_normalized_complaint_text(str(c.get("title", "")), str(c.get("description", "")))
            for c in candidates
        ]

        all_norm_texts = [query_norm, *cand_norm_texts]
        tfidf_sim_row = compute_tfidf_cosine_matrix(all_norm_texts)[0, 1:]

        semantic_sims: np.ndarray
        used_backend = "tfidf-normalized-fallback"

        if backend_override == "jaccard":
            semantic_sims = np.asarray(
                [compute_jaccard_similarity(query_raw, cr) for cr in cand_raw_texts],
                dtype=float,
            )
            used_backend = "jaccard-baseline"
        elif backend_override == "tfidf":
            semantic_sims = tfidf_sim_row
            used_backend = "tfidf-normalized"
        else:
            emb_mat, used_backend = self.encode_texts(all_norm_texts, allow_remote_download=False)
            if emb_mat is not None and len(emb_mat) == len(all_norm_texts):
                # L2-normalized dot product == cosine similarity
                dots = np.dot(emb_mat[1:], emb_mat[0])
                semantic_sims = np.clip(dots, 0.0, 1.0)
            else:
                semantic_sims = tfidf_sim_row

        q_lat = query.get("latitude")
        q_lng = query.get("longitude")
        q_cat_id = (query.get("categoryId") or "").strip().lower()
        q_cat_name = (query.get("category") or "").strip().lower()
        q_dept = (query.get("departmentId") or "").strip().lower()
        q_ts = parse_iso_timestamp(query.get("createdAt"))

        scored_matches: list[dict[str, Any]] = []

        for idx, cand in enumerate(candidates):
            sem_sim = float(semantic_sims[idx])
            lex_norm_sim = float(tfidf_sim_row[idx])
            raw_jaccard = float(compute_jaccard_similarity(query_raw, cand_raw_texts[idx]))
            # Blend dense semantic embedding with normalized lexical anchor signal
            text_signal = (
                raw_jaccard
                if backend_override == "jaccard"
                else min(1.0, 0.78 * sem_sim + 0.22 * lex_norm_sim)
            )

            c_cat_id = (cand.get("categoryId") or "").strip().lower()
            c_cat_name = (cand.get("category") or "").strip().lower()
            c_dept = (cand.get("departmentId") or "").strip().lower()
            if q_cat_id and c_cat_id:
                category_known = True
                category_match = q_cat_id == c_cat_id
            elif q_cat_name and c_cat_name:
                category_known = True
                category_match = q_cat_name == c_cat_name
            else:
                category_known = False
                category_match = False
            dept_match = bool(q_dept and c_dept and q_dept == c_dept)

            cat_signal = 1.0 if category_match else (0.75 if dept_match else (0.0 if category_known else 0.5))

            c_lat = cand.get("latitude")
            c_lng = cand.get("longitude")
            distance_meters: float | None = None
            if (
                isinstance(q_lat, (int, float))
                and isinstance(q_lng, (int, float))
                and isinstance(c_lat, (int, float))
                and isinstance(c_lng, (int, float))
            ):
                distance_meters = round(haversine_distance_meters(float(q_lat), float(q_lng), float(c_lat), float(c_lng)), 2)

            geo_signal = compute_geo_score(distance_meters, max_distance_meters=max_distance_meters)
            c_ts = parse_iso_timestamp(cand.get("createdAt"))
            temporal_signal, hours_apart = compute_temporal_score(
                q_ts,
                c_ts,
                half_life_days=DEFAULT_HALF_LIFE_DAYS,
                max_temporal_days=max_temporal_days,
            )

            reasons: list[str] = []
            cautions: list[str] = []

            if mode == "text_only":
                combined = text_signal
            elif mode == "text_category":
                if text_signal < MIN_TEXT_GATE:
                    combined = text_signal * 0.65
                elif category_known and not category_match and not dept_match:
                    combined = text_signal * 0.60
                else:
                    combined = min(1.0, 0.85 * text_signal + 0.15 * cat_signal)
            elif mode == "text_category_geo":
                if text_signal < MIN_TEXT_GATE:
                    combined = text_signal * 0.55
                else:
                    weights = [(0.62, text_signal), (0.10, cat_signal)]
                    if geo_signal is not None:
                        weights.append((0.28, geo_signal))
                    w_sum = sum(w for w, _ in weights)
                    combined = sum(w * v for w, v in weights) / w_sum
                    if distance_meters is not None and distance_meters > max_distance_meters:
                        combined *= 0.30
                    if category_known and not category_match and not dept_match:
                        combined *= 0.62
            else:
                # Full multi-factor mode: Text + Category + Geo + Time
                if text_signal < MIN_TEXT_GATE:
                    combined = text_signal * 0.50
                else:
                    weights = [(0.56, text_signal), (0.09, cat_signal)]
                    if geo_signal is not None:
                        weights.append((0.23, geo_signal))
                    if temporal_signal is not None:
                        weights.append((0.12, temporal_signal))
                    w_sum = sum(w for w, _ in weights)
                    combined = sum(w * v for w, v in weights) / w_sum
                    if distance_meters is not None and distance_meters > max_distance_meters:
                        combined *= 0.30
                    if hours_apart is not None and (hours_apart / 24.0) > max_temporal_days:
                        combined *= 0.38
                    if category_known and not category_match and not dept_match:
                        combined *= 0.62

            combined = round(float(max(0.0, min(1.0, combined))), 4)

            if sem_sim >= 0.62:
                reasons.append(f"High semantic match ({round(sem_sim * 100)}%)")
            elif sem_sim >= 0.42:
                reasons.append(f"Moderate semantic similarity ({round(sem_sim * 100)}%)")
            if raw_jaccard >= 0.30:
                reasons.append(f"Shared key terms ({round(raw_jaccard * 100)}% lexical overlap)")
            if category_match or dept_match:
                reasons.append("Same civic issue domain/category")
            elif category_known:
                cautions.append("Different complaint category")
            if distance_meters is not None:
                if distance_meters <= max_distance_meters:
                    reasons.append(f"Nearby location ({round(distance_meters)}m apart)")
                else:
                    cautions.append(f"Distant location ({round(distance_meters / 1000.0, 2)} km apart)")
            if hours_apart is not None:
                if hours_apart <= 72:
                    reasons.append(f"Reported within {max(1, round(hours_apart))}h window")
                elif hours_apart / 24.0 > max_temporal_days:
                    cautions.append(f"Stale time gap ({round(hours_apart / 24.0)} days apart)")

            scored_matches.append(
                {
                    "id": cand.get("id"),
                    "ticketId": cand.get("ticketId"),
                    "title": cand.get("title"),
                    "status": cand.get("status"),
                    "categoryId": cand.get("categoryId"),
                    "categoryName": cand.get("category"),
                    "departmentId": cand.get("departmentId"),
                    "departmentName": cand.get("departmentName"),
                    "sameDepartment": dept_match,
                    "categoryMatch": category_match,
                    "semanticScore": round(sem_sim, 4),
                    "lexicalScore": round(raw_jaccard, 4),
                    "geoScore": geo_signal,
                    "distanceMeters": distance_meters,
                    "temporalScore": temporal_signal,
                    "hoursApart": hours_apart,
                    "similarityScore": combined,
                    "reasons": reasons,
                    "cautions": cautions,
                    "latitude": c_lat,
                    "longitude": c_lng,
                    "createdAt": cand.get("createdAt"),
                }
            )

        filtered = [m for m in scored_matches if m["similarityScore"] >= threshold]
        filtered.sort(
            key=lambda m: (
                -m["similarityScore"],
                0 if m["categoryMatch"] else 1,
                m["distanceMeters"] if m["distanceMeters"] is not None else float("inf"),
            )
        )
        top_matches = filtered[: max(1, min(limit, 25))]

        clusters = self.build_clusters(query=query, matched_items=top_matches)
        elapsed_ms = max(0, int((time.perf_counter_ns() - start_ns) / 1_000_000))

        return {
            "ok": True,
            "modelVersion": DUPLICATE_ENGINE_VERSION,
            "semanticBackend": used_backend,
            "mode": mode,
            "inferenceMs": elapsed_ms,
            "matches": top_matches,
            "clusters": clusters,
        }

    @staticmethod
    def build_clusters(
        *,
        query: dict[str, Any],
        matched_items: list[dict[str, Any]],
        cluster_threshold: float = 0.56,
    ) -> list[dict[str, Any]]:
        """Group query + strong matches into a non-destructive incident cluster summary."""
        cluster_members = [m for m in matched_items if m["similarityScore"] >= cluster_threshold]
        if not cluster_members:
            return []

        lat_points = [
            float(p)
            for p in [query.get("latitude"), *(m.get("latitude") for m in cluster_members)]
            if isinstance(p, (int, float))
        ]
        lng_points = [
            float(p)
            for p in [query.get("longitude"), *(m.get("longitude") for m in cluster_members)]
            if isinstance(p, (int, float))
        ]

        centroid_lat = round(sum(lat_points) / len(lat_points), 6) if lat_points else None
        centroid_lng = round(sum(lng_points) / len(lng_points), 6) if lng_points else None

        avg_conf = round(sum(m["similarityScore"] for m in cluster_members) / len(cluster_members), 4)
        return [
            {
                "canonicalTitle": cluster_members[0].get("title") or query.get("title"),
                "recommendedPrimaryId": cluster_members[0].get("id"),
                "recommendedPrimaryTicketId": cluster_members[0].get("ticketId"),
                "memberComplaintIds": [m["id"] for m in cluster_members if m.get("id")],
                "memberCount": len(cluster_members) + (1 if query.get("id") else 0),
                "averageSimilarity": avg_conf,
                "centroidLatitude": centroid_lat,
                "centroidLongitude": centroid_lng,
            }
        ]
