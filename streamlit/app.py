"""
Grocery AI — Streamlit Edition
Waste less food, save more money — powered by any AI model you choose.

Drop this file + requirements.txt + .streamlit/config.toml into the root of
https://github.com/ninaibarguenponce-design/grocery-ai (or run inside streamlit/)
and deploy directly on Streamlit Community Cloud.
"""

from __future__ import annotations

import base64
import hashlib
import io
import ipaddress
import json
import os
import re
import secrets
import time
import urllib.parse
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests
import streamlit as st
from PIL import Image

# ---------------------------------------------------------------------------
# Page configuration
# ---------------------------------------------------------------------------

st.set_page_config(
    page_title="Grocery AI — Waste Less Food, Save More Money",
    page_icon="🥬",
    layout="wide",
    initial_sidebar_state="expanded",
)

# ---------------------------------------------------------------------------
# Data discovery (supports both GitHub repo root & this workspace layout)
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).resolve().parent
SEARCH_ROOTS = [SCRIPT_DIR, SCRIPT_DIR.parent, Path.cwd()]


def find_existing_file(candidates: list[str]) -> Path | None:
    for root in SEARCH_ROOTS:
        for rel in candidates:
            p = root / rel
            if p.is_file():
                return p
    return None


@st.cache_data(show_spinner=False)
def load_foodkeeper() -> list[list[Any]]:
    path = find_existing_file(
        ["data/foodkeeper_compact.json", "src/data/foodkeeper_compact.json"]
    )
    if not path:
        return []
    return json.loads(path.read_text(encoding="utf-8"))


@st.cache_data(show_spinner=False)
def load_samples() -> list[dict[str, Any]]:
    keys_path = find_existing_file(
        ["samples/answer_keys.json", "src/data/answer_keys.json"]
    )
    if not keys_path:
        return []
    raw_keys = json.loads(keys_path.read_text(encoding="utf-8"))
    short_names = {
        "A": "Harvest Lane",
        "B": "Capitol Fresh",
        "C": "Riverside (hard)",
    }
    samples: list[dict[str, Any]] = []
    for k in raw_keys:
        m, d, y_raw = k["purchase_date"].split("/")
        y = int(y_raw)
        if y < 100:
            y += 2000
        k["purchase_iso"] = f"{y:04d}-{int(m):02d}-{int(d):02d}"
        jpg_name = k["file"].replace(".png", ".jpg")
        img_path = find_existing_file(
            [f"samples/{jpg_name}", f"public/samples/{jpg_name}", f"samples/{k['file']}"]
        )
        samples.append(
            {
                "id": k["id"],
                "short": short_names.get(k["id"], k["id"]),
                "img_path": str(img_path) if img_path else None,
                "key": k,
            }
        )
    return samples


FK = load_foodkeeper()
SAMPLES = load_samples()
FK_INDEX_BY_NAME = {row[0].lower(): idx for idx, row in enumerate(FK)}
FK_PROMPT_LIST = "\n".join(f"{i}|{r[0]}|{r[1]}" for i, r in enumerate(FK))

ZONES = ["fridge", "pantry", "freezer"]
ZONE_INDEX = {"fridge": 2, "pantry": 3, "freezer": 4}
SUGGEST_DAYS = 7
DIETS = [
    "Vegetarian",
    "Vegan",
    "Pescatarian",
    "Gluten-free",
    "Dairy-free",
    "Nut allergy",
]

# ---------------------------------------------------------------------------
# Date, USDA FoodKeeper, emoji & fun facts helpers
# ---------------------------------------------------------------------------


def real_today_iso() -> str:
    return date.today().isoformat()


def today_iso() -> str:
    return st.session_state.get("sim_today") or real_today_iso()


def parse_iso(s: str) -> date:
    return date.fromisoformat(s)


def add_days(iso_str: str, n: int) -> str:
    return (parse_iso(iso_str) + timedelta(days=n)).isoformat()


def diff_days(a: str, b: str) -> int:
    return (parse_iso(a) - parse_iso(b)).days


def nice_date(iso_str: str) -> str:
    d = parse_iso(iso_str)
    return d.strftime("%a, %b %-d") if os.name != "nt" else d.strftime("%a, %b %d")


def fmt_money(val: float) -> str:
    return f"${round(float(val or 0), 2):.2f}"


def zone_range(fk_id: int | None, zone: str) -> list[int] | None:
    if fk_id is None or not (0 <= fk_id < len(FK)):
        return None
    return FK[fk_id][ZONE_INDEX[zone]]


def best_zone(fk_id: int | None) -> str:
    if fk_id is None or not (0 <= fk_id < len(FK)):
        return "fridge"
    for z in ("fridge", "pantry"):
        if FK[fk_id][ZONE_INDEX[z]]:
            return z
    return "fridge"


def range_text(rg: list[int] | None) -> str:
    if not rg:
        return ""
    return f"{rg[0]} days" if rg[0] == rg[1] else f"{rg[0]}–{rg[1]} days"


def row_expiry(row: dict[str, Any], purchase_date: str) -> dict[str, Any]:
    if row.get("labelDate"):
        return {"date": row["labelDate"], "source": "label", "range": None}
    rg = zone_range(row.get("fkId"), row.get("storage", "fridge"))
    if not rg:
        return {
            "date": add_days(purchase_date, SUGGEST_DAYS),
            "source": "suggested",
            "range": None,
        }
    return {"date": add_days(purchase_date, rg[0]), "source": "usda", "range": rg}


def waste_of(item: dict[str, Any]) -> float:
    if item.get("status") != "tossed":
        return 0.0
    price = float(item.get("price", 0.0))
    return round(round(price * 100) / 2) / 100 if item.get("partial") else price


def days_text(d: int) -> str:
    if d < 0:
        return f"Past date by {-d} day{'' if d == -1 else 's'}"
    if d == 0:
        return "Use today"
    return f"{d} day{'' if d == 1 else 's'} left"


def stage_of(d: int) -> str:
    if d < 0:
        return "past"
    if d <= 2:
        return "urgent"
    if d <= 5:
        return "expiring"
    return "fresh"


EMOJI_RULES: list[tuple[re.Pattern[str], str, str | None]] = [
    (re.compile(r"broth|stock|soup|\bstews\b", re.I), "🍲", "soup"),
    (re.compile(r"ice cream|sherbet|sorbet", re.I), "🍦", "icecream"),
    (re.compile(r"chocolate", re.I), "🍫", "chocolate"),
    (re.compile(r"juice|\bnectar\b|cider", re.I), "🧃", "juice"),
    (re.compile(r"coffee", re.I), "☕", "coffee"),
    (re.compile(r"\btea\b", re.I), "🍵", "tea"),
    (re.compile(r"tortilla|taco", re.I), "🌮", "tortilla"),
    (re.compile(r"salad|spring mix|slaw", re.I), "🥗", "salad"),
    (re.compile(r"strawberr", re.I), "🍓", "strawberry"),
    (re.compile(r"tomato", re.I), "🍅", "tomato"),
    (re.compile(r"blueberr|raspberr|blackberr|cranberr|berries", re.I), "🫐", "berries"),
    (re.compile(r"banana|plantain", re.I), "🍌", "banana"),
    (re.compile(r"avocado|guacamole", re.I), "🥑", "avocado"),
    (re.compile(r"citrus|lemon|lime|orange|grapefruit", re.I), "🍋", "citrus"),
    (re.compile(r"apple", re.I), "🍎", "apple"),
    (re.compile(r"broccoli|cauliflower|brussels", re.I), "🥦", "broccoli"),
    (re.compile(r"spinach|lettuce|greens|kale|chard|arugula|cabbage", re.I), "🥬", "greens"),
    (re.compile(r"carrot", re.I), "🥕", "carrot"),
    (re.compile(r"zucchini|cucumber", re.I), "🥒", "zucchini"),
    (re.compile(r"jalap|hot pepper|serrano|habanero", re.I), "🌶️", "hotpepper"),
    (re.compile(r"\bpeppers?\b", re.I), "🫑", "pepper"),
    (re.compile(r"mushroom", re.I), "🍄", "mushroom"),
    (re.compile(r"garlic", re.I), "🧄", "garlic"),
    (re.compile(r"onion|leek|shallot|scallion", re.I), "🧅", "onion"),
    (re.compile(r"ginger", re.I), "🌿", "ginger"),
    (re.compile(r"cilantro|coriander", re.I), "🌿", "cilantro"),
    (re.compile(r"basil|parsley|mint|thyme|rosemary|herb", re.I), "🌿", "herbs"),
    (re.compile(r"fish|salmon|tuna|\bcod\b|trout", re.I), "🐟", "fish"),
    (re.compile(r"shrimp|prawn", re.I), "🦐", "shrimp"),
    (re.compile(r"hummus|tahini", re.I), "🥙", "hummus"),
    (re.compile(r"bagel", re.I), "🥯", "bagel"),
    (re.compile(r"bread|\bbuns?\b|rolls|baguette|sourdough", re.I), "🍞", "bread"),
    (re.compile(r"yogurt|kefir", re.I), "🥣", "yogurt"),
    (re.compile(r"cheese|ricotta|mozzarella|cheddar|parmesan", re.I), "🧀", "cheese"),
    (re.compile(r"buttermilk|milk|cream|half and half|half & half", re.I), "🥛", "milk"),
    (re.compile(r"butter|margarine|ghee", re.I), "🧈", "butter"),
    (re.compile(r"\beggs?\b", re.I), "🥚", "eggs"),
    (re.compile(r"bacon", re.I), "🥓", "bacon"),
    (re.compile(r"chicken|turkey|poultry", re.I), "🍗", "chicken"),
    (re.compile(r"beef|steak|lamb|pork|sausage|ham|meat", re.I), "🥩", "beef"),
    (re.compile(r"tofu|tempeh|soy", re.I), "🥢", "tofu"),
]

FACTS: dict[str, list[str]] = {
    "strawberry": [
        "A strawberry wears its seeds on the outside, about 200 of them.",
        "Botanically, strawberries aren't true berries, but bananas are.",
    ],
    "berries": [
        "Blueberries are one of the few fruits native to North America.",
        "A raspberry is a cluster of tiny fruits called drupelets, each with its own seed.",
    ],
    "banana": [
        "Botanically, a banana is a berry.",
        "Bananas curve because they grow upward, toward the sun.",
    ],
    "avocado": [
        "An avocado is a big berry with a single seed.",
        "Every Hass avocado traces back to one tree planted in California in the 1920s.",
    ],
    "broccoli": [
        "Broccoli, cabbage, kale and cauliflower are all the same plant species.",
        "The broccoli we eat is a bunch of tiny flower buds that haven't opened yet.",
    ],
    "greens": [
        "Leafy greens stay crisp longer with a dry paper towel in the bag to soak up extra moisture.",
        "Spinach is a close relative of beets and chard.",
    ],
    "zucchini": ["Zucchini is botanically a fruit.", "Zucchini flowers are edible too."],
    "hotpepper": [
        "Most of a chili's heat is in the white ribs inside, not just the seeds.",
        "Jalapeños are named after Xalapa, a city in Mexico.",
    ],
    "ginger": ["Ginger is a rhizome, an underground stem related to turmeric and cardamom."],
    "cilantro": ["Cilantro and coriander come from the same plant: the leaves versus the seeds."],
    "hummus": ["Hummus means 'chickpeas' in Arabic."],
    "bagel": ["Bagels are boiled before they're baked, which gives them their chewy crust."],
    "bread": [
        "Bread goes stale faster in the fridge than on the counter.",
        "Sourdough rises with wild yeast and friendly bacteria instead of packaged yeast.",
    ],
    "yogurt": [
        "Greek yogurt is strained to remove much of its whey, which makes it thick.",
    ],
    "cheese": [
        "It takes about 10 pounds of milk to make one pound of cheese.",
        "Mozzarella was first made from water buffalo milk.",
    ],
    "milk": ["Milk is homogenized so the cream doesn't rise to the top."],
    "eggs": [
        "Brown and white eggs are the same inside; shell color depends on the hen's breed.",
        "A fresh egg sinks in water, while an older one tends to float.",
    ],
    "chicken": [
        "The USDA safe cooking temperature for all chicken is 165°F.",
        "Chicken thighs are dark meat because those muscles work harder and store more oxygen.",
    ],
    "beef": [
        "'80/20' ground beef means 80% lean meat and 20% fat.",
        "The USDA safe cooking temperature for ground beef is 160°F.",
    ],
    "fish": [
        "Fresh fish should smell like the sea, not fishy.",
        "Wild salmon get their pink color from the krill and shrimp they eat.",
    ],
    "tofu": ["Tofu is made a bit like cheese: soy milk is curdled and pressed into blocks."],
    "salad": ["Dressing a salad right before serving keeps the leaves crisp."],
    "tortilla": ["People in Mesoamerica have been making corn tortillas for thousands of years."],
    "juice": ["Store-bought juice is pasteurized so it's safe and keeps longer."],
}


def food_look(fk_id: int | None, name: str) -> tuple[str, str | None]:
    fk_name = FK[fk_id][0] if fk_id is not None and 0 <= fk_id < len(FK) else ""
    for text in (fk_name, name):
        if not text:
            continue
        for pat, emo, key in EMOJI_RULES:
            if pat.search(text):
                return emo, key
    return "🛒", None


def facts_for(item: dict[str, Any]) -> list[str]:
    _, key = food_look(item.get("fkId"), item.get("name", ""))
    if key and key in FACTS:
        return FACTS[key]
    return [f"Your dates come from the USDA FoodKeeper, which covers {len(FK)} foods."]


# ---------------------------------------------------------------------------
# Secrets & Provider Configuration
# ---------------------------------------------------------------------------


def get_secret(name: str) -> str:
    try:
        if name in st.secrets:
            val = str(st.secrets[name]).strip()
            if val and not val.startswith("MY_"):
                return val
    except Exception:
        pass
    val = os.environ.get(name, "").strip()
    return "" if val.startswith("MY_") else val


def is_valid_custom_base_url(url: str) -> str | None:
    if not url:
        return None
    try:
        parsed = urllib.parse.urlparse(url.strip())
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in ("http", "https") or not host:
            return None
        # Always block cloud metadata endpoints
        if host in ("169.254.169.254", "metadata.google.internal"):
            return None
        try:
            ip = ipaddress.ip_address(host)
            if ip.is_link_local:
                return None
            # Allow localhost/loopback only for local self-hosting (e.g. Ollama)
            if ip.is_private and not ip.is_loopback:
                return None
        except ValueError:
            pass
        if parsed.scheme == "http" and host not in ("localhost", "127.0.0.1"):
            return None
        return f"{parsed.scheme}://{parsed.netloc}{parsed.path.rstrip('/')}"
    except Exception:
        return None


def get_provider_catalog() -> list[dict[str, Any]]:
    or_connected = bool(st.session_state.get("openrouter_api_key"))
    custom_url = is_valid_custom_base_url(get_secret("CUSTOM_AI_BASE_URL"))
    custom_name = get_secret("CUSTOM_AI_NAME") or "Custom / Local Ollama"
    custom_model = get_secret("CUSTOM_AI_MODEL") or "qwen2.5vl:7b"

    return [
        {
            "id": "openrouter",
            "name": "OpenRouter",
            "protocol": "OAuth PKCE · 300+ Models",
            "secret": "Connect account or OPENROUTER_API_KEY",
            "configured": or_connected or bool(get_secret("OPENROUTER_API_KEY")),
            "default_vision": "openai/gpt-4o-mini",
            "default_recipe": "openai/gpt-4o-mini",
            "models": [
                {"id": "anthropic/claude-sonnet-4.5", "label": "Claude Sonnet 4.5 (Anthropic)", "vision": True, "note": "Vision + text"},
                {"id": "anthropic/claude-haiku-4.5", "label": "Claude Haiku 4.5 (Anthropic)", "vision": True, "note": "Fast recipes"},
                {"id": "openai/gpt-4o", "label": "GPT-4o (OpenAI)", "vision": True, "note": "High-accuracy vision"},
                {"id": "openai/gpt-4o-mini", "label": "GPT-4o mini (OpenAI)", "vision": True, "note": "Fast & affordable"},
                {"id": "google/gemini-2.5-flash", "label": "Gemini 2.5 Flash (Google)", "vision": True, "note": "Fast vision + text"},
                {"id": "qwen/qwen2.5-vl-72b-instruct", "label": "Qwen 2.5 VL 72B (Open Weight)", "vision": True, "note": "Open-weight vision"},
                {"id": "meta-llama/llama-3.3-70b-instruct", "label": "Llama 3.3 70B (Open Weight)", "vision": False, "note": "Open-weight text"},
            ],
        },
        {
            "id": "gemini",
            "name": "Google Gemini",
            "protocol": "google-genai SDK",
            "secret": "GEMINI_API_KEY",
            "configured": bool(get_secret("GEMINI_API_KEY")),
            "default_vision": "gemini-4-hydrogen",
            "default_recipe": "gemini-4-hydrogen",
            "models": [
                {"id": "gemini-4-hydrogen", "label": "Gemini 4 Hydrogen", "vision": True, "note": "Balanced accuracy & speed"},
                {"id": "gemini-3.1-flash-lite", "label": "Gemini 3.1 Flash Lite", "vision": True, "note": "Fast lightweight"},
            ],
        },
        {
            "id": "openai",
            "name": "OpenAI",
            "protocol": "OpenAI SDK",
            "secret": "OPENAI_API_KEY",
            "configured": bool(get_secret("OPENAI_API_KEY")),
            "default_vision": "gpt-4o",
            "default_recipe": "gpt-4o-mini",
            "models": [
                {"id": "gpt-4o", "label": "GPT-4o", "vision": True, "note": "High-accuracy vision"},
                {"id": "gpt-4o-mini", "label": "GPT-4o mini", "vision": True, "note": "Fast & low-cost"},
                {"id": "gpt-4.1", "label": "GPT-4.1", "vision": True, "note": "Strong instruction following"},
                {"id": "gpt-4.1-mini", "label": "GPT-4.1 mini", "vision": True, "note": "Quick general"},
            ],
        },
        {
            "id": "anthropic",
            "name": "Anthropic Claude",
            "protocol": "Anthropic Messages API",
            "secret": "ANTHROPIC_API_KEY",
            "configured": bool(get_secret("ANTHROPIC_API_KEY")),
            "default_vision": "claude-sonnet-4-5",
            "default_recipe": "claude-haiku-4-5",
            "models": [
                {"id": "claude-sonnet-4-5", "label": "Claude Sonnet 4.5", "vision": True, "note": "High-accuracy vision"},
                {"id": "claude-haiku-4-5", "label": "Claude Haiku 4.5", "vision": True, "note": "Fast recipes"},
                {"id": "claude-opus-4-1", "label": "Claude Opus 4.1", "vision": True, "note": "Maximum reasoning"},
            ],
        },
        {
            "id": "groq",
            "name": "Groq",
            "protocol": "OpenAI-Compatible",
            "secret": "GROQ_API_KEY",
            "configured": bool(get_secret("GROQ_API_KEY")),
            "default_vision": "meta-llama/llama-4-scout-17b-16e-instruct",
            "default_recipe": "llama-3.3-70b-versatile",
            "models": [
                {"id": "meta-llama/llama-4-scout-17b-16e-instruct", "label": "Llama 4 Scout 17B Vision", "vision": True, "note": "Fast open vision"},
                {"id": "llama-3.3-70b-versatile", "label": "Llama 3.3 70B Versatile", "vision": False, "note": "Fast text"},
            ],
        },
        {
            "id": "mistral",
            "name": "Mistral AI",
            "protocol": "OpenAI-Compatible",
            "secret": "MISTRAL_API_KEY",
            "configured": bool(get_secret("MISTRAL_API_KEY")),
            "default_vision": "pixtral-large-latest",
            "default_recipe": "mistral-small-latest",
            "models": [
                {"id": "pixtral-large-latest", "label": "Pixtral Large", "vision": True, "note": "Vision specialist"},
                {"id": "mistral-small-latest", "label": "Mistral Small", "vision": True, "note": "Fast & efficient"},
            ],
        },
        {
            "id": "custom",
            "name": custom_name,
            "protocol": "OpenAI-Compatible",
            "secret": "CUSTOM_AI_BASE_URL (+ CUSTOM_AI_API_KEY)",
            "configured": bool(custom_url),
            "default_vision": custom_model,
            "default_recipe": custom_model,
            "models": [
                {"id": custom_model, "label": custom_model, "vision": True, "note": "Configured default"},
            ],
        },
    ]


# ---------------------------------------------------------------------------
# OpenRouter OAuth PKCE & Live Model Catalog
# ---------------------------------------------------------------------------


@st.cache_resource
def get_pkce_store() -> dict[str, tuple[str, float]]:
    """Process-wide short-lived PKCE verifier store surviving browser redirect."""
    return {}


def detect_app_url() -> str:
    configured = get_secret("APP_URL")
    if configured:
        return configured.rstrip("/")
    try:
        headers = st.context.headers
        host = headers.get("host") or headers.get("Host") or ""
        if host:
            scheme = "http" if host.startswith(("localhost", "127.0.0.1")) else "https"
            return f"{scheme}://{host}".rstrip("/")
    except Exception:
        pass
    return "http://localhost:8501"


def create_openrouter_auth_url() -> str:
    store = get_pkce_store()
    now = time.time()
    for k in [k for k, (_, ts) in store.items() if now - ts > 600]:
        store.pop(k, None)

    flow_id = secrets.token_hex(16)
    code_verifier = secrets.token_urlsafe(32)
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    code_challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    store[flow_id] = (code_verifier, now)

    base_url = detect_app_url()
    callback_url = f"{base_url}?or_flow={flow_id}"
    params = urllib.parse.urlencode(
        {
            "callback_url": callback_url,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
    )
    return f"https://openrouter.ai/auth?{params}"


def handle_openrouter_callback_if_present() -> None:
    qp = st.query_params
    code = qp.get("code")
    flow_id = qp.get("or_flow")

    # Handle case where upstream appends ?code=... onto an existing ?or_flow=...
    if flow_id and "?code=" in flow_id and not code:
        flow_id, code = flow_id.split("?code=", 1)

    if not code:
        return

    store = get_pkce_store()
    entry = store.pop(flow_id, None) if flow_id else None
    st.query_params.clear()

    if not entry:
        st.session_state["oauth_notice"] = (
            "error",
            "OpenRouter login session expired. Click 'Connect with OpenRouter' to try again.",
        )
        return

    code_verifier, _ = entry
    try:
        resp = requests.post(
            "https://openrouter.ai/api/v1/auth/keys",
            json={
                "code": code,
                "code_verifier": code_verifier,
                "code_challenge_method": "S256",
            },
            timeout=20,
        )
        resp.raise_for_status()
        api_key = (resp.json() or {}).get("key", "").strip()
        if not api_key:
            raise ValueError("OpenRouter did not return an API key.")

        account = {"label": "OpenRouter account", "limit_remaining": None}
        try:
            info_resp = requests.get(
                "https://openrouter.ai/api/v1/auth/key",
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=10,
            )
            if info_resp.ok:
                data = (info_resp.json() or {}).get("data") or {}
                account = {
                    "label": data.get("label") or "OpenRouter account",
                    "limit_remaining": data.get("limit_remaining"),
                }
        except Exception:
            pass

        st.session_state["openrouter_api_key"] = api_key
        st.session_state["openrouter_account"] = account
        st.session_state["vision_provider"] = "openrouter"
        st.session_state["vision_model"] = "openai/gpt-4o-mini"
        st.session_state["recipe_provider"] = "openrouter"
        st.session_state["recipe_model"] = "openai/gpt-4o-mini"
        st.session_state["oauth_notice"] = (
            "success",
            "OpenRouter account connected — 300+ models are now ready.",
        )
    except Exception as exc:
        st.session_state["oauth_notice"] = (
            "error",
            f"OpenRouter sign-in failed: {exc}",
        )


@st.cache_data(ttl=900, show_spinner=False)
def fetch_openrouter_models() -> list[dict[str, Any]]:
    try:
        resp = requests.get("https://openrouter.ai/api/v1/models", timeout=12)
        resp.raise_for_status()
        data = (resp.json() or {}).get("data") or []
        models: list[dict[str, Any]] = []
        for m in data:
            mid = m.get("id")
            if not isinstance(mid, str):
                continue
            arch = m.get("architecture") or {}
            input_mods = arch.get("input_modalities") or []
            modality = str(arch.get("modality") or "").lower()
            vision = (
                "image" in input_mods
                or "image" in modality
                or bool(
                    re.search(
                        r"vision|vl|gpt-4o|gpt-4\.1|claude-3|claude-4|claude-sonnet|claude-haiku|claude-opus|gemini|pixtral",
                        mid,
                        re.I,
                    )
                )
            )
            pricing = m.get("pricing") or {}
            price_note = ""
            try:
                p_in = float(pricing.get("prompt", -1))
                if p_in == 0:
                    price_note = "Free"
                elif p_in > 0:
                    price_note = f"${p_in * 1_000_000:.2f}/M in"
            except Exception:
                pass
            note = " · ".join(x for x in ("Vision + text" if vision else "Text", price_note) if x)
            models.append(
                {
                    "id": mid,
                    "label": str(m.get("name") or mid)[:72],
                    "vision": vision,
                    "note": note,
                }
            )
        models.sort(key=lambda x: x["label"].lower())
        return models
    except Exception:
        return []


# ---------------------------------------------------------------------------
# Unified Open AI Invocation Layer
# ---------------------------------------------------------------------------


def extract_json(raw: str) -> Any:
    text = raw.strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.I)
    if fenced:
        try:
            return json.loads(fenced.group(1).strip())
        except Exception:
            pass
    first_obj = text.find("{")
    first_arr = text.find("[")
    pairs = (("[", "]"), ("{", "}")) if (first_arr >= 0 and (first_obj < 0 or first_arr < first_obj)) else (("{", "}"), ("[", "]"))
    for o, c in pairs:
        a, b = text.find(o), text.rfind(c)
        if a >= 0 and b > a:
            try:
                return json.loads(text[a : b + 1])
            except Exception:
                pass
    raise ValueError("The AI model did not return valid JSON. Try again or pick another model.")


def invoke_ai(
    provider: str,
    model: str,
    prompt: str,
    image_bytes: bytes | None = None,
    mime_type: str = "image/jpeg",
    json_mode: bool = False,
) -> str:
    model = model.strip()
    if not model:
        raise ValueError("Please enter or select a model ID.")

    if provider == "gemini":
        api_key = get_secret("GEMINI_API_KEY")
        if not api_key:
            raise ValueError("GEMINI_API_KEY is not configured in Streamlit Secrets.")
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        parts: list[Any] = []
        if image_bytes:
            parts.append(types.Part.from_bytes(data=image_bytes, mime_type=mime_type))
        parts.append(prompt)
        cfg = types.GenerateContentConfig(response_mime_type="application/json") if json_mode else None
        resp = client.models.generate_content(model=model, contents=parts, config=cfg)
        return resp.text or ""

    if provider == "anthropic":
        api_key = get_secret("ANTHROPIC_API_KEY")
        if not api_key:
            raise ValueError("ANTHROPIC_API_KEY is not configured in Streamlit Secrets.")
        content: list[dict[str, Any]] = []
        if image_bytes:
            content.append(
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": mime_type,
                        "data": base64.b64encode(image_bytes).decode("ascii"),
                    },
                }
            )
        content.append({"type": "text", "text": prompt})
        resp = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "Content-Type": "application/json",
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
            },
            json={"model": model, "max_tokens": 4096, "messages": [{"role": "user", "content": content}]},
            timeout=90,
        )
        if not resp.ok:
            raise RuntimeError(f"Anthropic error ({resp.status_code}): {resp.text[:240]}")
        blocks = (resp.json() or {}).get("content") or []
        return "".join(b.get("text", "") for b in blocks if b.get("type") == "text")

    # OpenAI-compatible providers: OpenRouter, OpenAI, Groq, Mistral, Custom/Ollama
    from openai import OpenAI

    endpoints = {
        "openrouter": ("https://openrouter.ai/api/v1", st.session_state.get("openrouter_api_key") or get_secret("OPENROUTER_API_KEY")),
        "openai": ("https://api.openai.com/v1", get_secret("OPENAI_API_KEY")),
        "groq": ("https://api.groq.com/openai/v1", get_secret("GROQ_API_KEY")),
        "mistral": ("https://api.mistral.ai/v1", get_secret("MISTRAL_API_KEY")),
    }

    if provider == "custom":
        base_url = is_valid_custom_base_url(get_secret("CUSTOM_AI_BASE_URL"))
        if not base_url:
            raise ValueError("CUSTOM_AI_BASE_URL is not set or invalid.")
        api_key = get_secret("CUSTOM_AI_API_KEY") or "ollama"
    elif provider in endpoints:
        base_url, api_key = endpoints[provider]
        if not api_key:
            if provider == "openrouter":
                raise ValueError("Click 'Connect with OpenRouter' first (or add OPENROUTER_API_KEY in Secrets).")
            raise ValueError(f"{provider.upper()}_API_KEY is not configured in Streamlit Secrets.")
    else:
        raise ValueError(f"Unsupported provider: {provider}")

    extra_headers = {}
    if provider == "openrouter":
        extra_headers = {"HTTP-Referer": detect_app_url(), "X-Title": "Grocery AI"}

    client = OpenAI(base_url=base_url, api_key=api_key, default_headers=extra_headers)
    if image_bytes:
        b64 = base64.b64encode(image_bytes).decode("ascii")
        user_content: Any = [
            {"type": "image_url", "image_url": {"url": f"data:{mime_type};base64,{b64}"}},
            {"type": "text", "text": prompt},
        ]
    else:
        user_content = prompt

    completion = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": user_content}],
    )
    msg_content = completion.choices[0].message.content
    if isinstance(msg_content, str):
        return msg_content
    if isinstance(msg_content, list):
        return "".join(part.get("text", "") for part in msg_content if isinstance(part, dict))
    return ""


# ---------------------------------------------------------------------------
# Prompts, Golden-Set Scorer & Diet Safety Checks
# ---------------------------------------------------------------------------


def build_receipt_prompt() -> str:
    return f"""You are the receipt reader inside Grocery AI, an app that helps households waste less food.
The image is a photo of a grocery receipt. Read it and return ONLY one JSON object, no other text.

Rules:
- List every product line printed on the receipt exactly once, in order, including non-food products, fees, discounts, coupons and voided lines. Do not list subtotal, tax, total, payment, change or loyalty-summary lines.
- For a product sold by weight or count (a second line like "1.62 lb @ 4.79/lb" or "4 @ 0.23"), report ONE item whose price is the extended line price.
- "line" = the product text as printed (e.g. "ORG BRCLI CRWN"). "name" = a plain-English grocery name (e.g. "Organic broccoli crowns").
- is_food = true only for food or drink the household will store and eat. Set is_food = false and give exclude_reason for: "non-food", "fee", "discount", "coupon", "voided".
- For food items, choose foodkeeper_id: the id of the closest food in the USDA FoodKeeper list below ("id|name|category"). Prefer fresh items over canned/frozen unless the receipt says otherwise. If nothing fits, use null.
- storage = "fridge", "pantry" or "freezer".
- match_confidence = "high", "medium" or "low".
- purchase_date: YYYY-MM-DD (assume 20xx for 2-digit years), or null if unreadable.
- PRIVACY: never copy card numbers, loyalty/member numbers, people's names, or authorization codes.

JSON shape:
{{"store":"STORE NAME","purchase_date":"2026-11-28","items":[{{"line":"BROCCOLI CROWNS","name":"Broccoli crowns","price":2.49,"is_food":true,"exclude_reason":null,"foodkeeper_id":244,"storage":"fridge","match_confidence":"high"}}]}}

USDA FoodKeeper list:
{FK_PROMPT_LIST}"""


def build_recipe_prompt(
    soon: list[tuple[int, dict[str, Any]]],
    rest: list[tuple[int, dict[str, Any]]],
    diets: list[str],
    dislikes: str,
    fresh: bool,
) -> str:
    t_iso = today_iso()
    fmt = lambda pair: f"{pair[0]}|{pair[1]['name']}|{days_text(diff_days(pair[1]['expires'], t_iso))}"
    extra = "\nGive a fresh, different set of 3 creative home recipes." if fresh else ""
    return f"""You plan meals for Grocery AI, an app that helps people use food before it spoils.
Suggest exactly 3 simple home recipes (under 45 minutes). Each recipe MUST use at least 2 of the "expiring soon" items, prioritizing the ones with the fewest days left.
Only use items from the two lists below plus common pantry staples (oil, salt, pepper, spices, flour, rice, pasta, garlic, onion, vinegar, soy sauce). Never invent fridge items.
Diet profile: {", ".join(diets) if diets else "no restrictions"}. Dislikes / never use: {dislikes or "none"}. Respect these strictly.{extra}

Expiring soon (id|name|days left):
{chr(10).join(fmt(p) for p in soon)}

Also in the fridge (id|name|days left):
{chr(10).join(fmt(p) for p in rest) if rest else "(nothing else)"}

Reply with ONLY a JSON array of 3 objects:
[{{"title":"Broccoli cheddar frittata","minutes":25,"uses":[3,5],"pantry_staples":["olive oil","salt"],"steps":["Whisk eggs...","..."],"why":"Uses the broccoli before it turns"}}]
"uses" lists the integer ids of fridge items used. Keep 4-6 short steps per recipe."""


def _norm(s: str) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(s).upper())


def score_against_key(sample_id: str, rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    sample = next((s for s in SAMPLES if s["id"] == sample_id), None)
    if not sample:
        return None
    key = sample["key"]
    used: set[int] = set()
    misses, wrong_match, false_adds = [], [], []
    found = matched = 0

    for f in key["food_items"]:
        best = -1
        for i, r in enumerate(rows):
            if i in used or not r["include"]:
                continue
            price_ok = abs(float(r["price"]) - float(f["price"])) < 0.015
            line_ok = _norm(f["receipt_line"])[:6] in _norm(r["line"])
            if price_ok and (line_ok or best < 0):
                best = i
        if best < 0:
            misses.append(f["receipt_line"])
            continue
        used.add(best)
        found += 1
        fk_id = rows[best]["fkId"]
        got = FK[fk_id][0] if fk_id is not None and 0 <= fk_id < len(FK) else "(no match)"
        accepted = [f["foodkeeper"], *f.get("also_accept", [])]
        if any(a.lower() == got.lower() for a in accepted):
            matched += 1
        else:
            wrong_match.append(f"{f['receipt_line']}: expected “{f['foodkeeper']}”, got “{got}”")

    for i, r in enumerate(rows):
        if r["include"] and i not in used:
            false_adds.append(f"{r['line']} ({fmt_money(r['price'])})")

    n = len(key["food_items"])
    return {
        "n": n,
        "found": found,
        "matched": matched,
        "misses": misses,
        "wrongMatch": wrong_match,
        "falseAdds": false_adds,
        "summary": {
            "itemsFound": f"{found}/{n}",
            "usdaMatch": f"{matched}/{n}",
            "wrongAdds": len(false_adds),
            "perfect": found == n and matched == n and not false_adds,
        },
    }


MEAT_RE = re.compile(r"(beef|chicken|pork|turkey|lamb|veal|bison|goat|ham|bacon|sausage|salmon|fish|tuna|shrimp|crab|lobster|seafood)", re.I)
FISH_RE = re.compile(r"(salmon|fish|tuna|shrimp|crab|lobster|seafood)", re.I)
DAIRY_RE = re.compile(r"(milk|cheese|yogurt|cream|butter|half and half|mozzarella|cheddar)", re.I)
NUTS_RE = re.compile(r"(nut|almond|peanut|cashew|walnut|pecan|pistachio)", re.I)


def diet_flags(rec: dict[str, Any], active_by_idx: dict[int, dict[str, Any]], diets: list[str]) -> list[str]:
    flags: list[str] = []
    names = " | ".join(
        [active_by_idx[i]["name"] for i in rec.get("uses", []) if i in active_by_idx]
        + list(rec.get("pantry_staples", []))
    )
    if ("Vegetarian" in diets or "Vegan" in diets) and MEAT_RE.search(names):
        flags.append("uses meat or fish, but your profile is vegetarian")
    if "Pescatarian" in diets and MEAT_RE.search(FISH_RE.sub("", names)):
        flags.append("uses meat, but your profile is pescatarian")
    if ("Vegan" in diets or "Dairy-free" in diets) and DAIRY_RE.search(names):
        flags.append("uses dairy, but your profile avoids it")
    if "Nut allergy" in diets and NUTS_RE.search(names):
        flags.append("mentions nuts, but your profile lists a nut allergy")
    if any(i not in active_by_idx for i in rec.get("uses", [])):
        flags.append("lists an item that isn't in your fridge")
    return flags


# ---------------------------------------------------------------------------
# Session state initialization
# ---------------------------------------------------------------------------


def init_state() -> None:
    defaults: dict[str, Any] = {
        "items": [],
        "answered": {},
        "snoozed": {},
        "tests": [],
        "diets": [],
        "dislikes": "",
        "demo": True,
        "sim_today": None,
        "fact_idx": 0,
        "scan": None,
        "recipes": None,
        "recipes_model": None,
        "openrouter_api_key": None,
        "openrouter_account": None,
        "vision_provider": None,
        "vision_model": None,
        "recipe_provider": None,
        "recipe_model": None,
        "checkin_step": 1,
        "checkin_eaten": {},
        "checkin_tossed": set(),
    }
    for k, v in defaults.items():
        if k not in st.session_state:
            st.session_state[k] = v

    catalog = get_provider_catalog()
    first_ready = next((p for p in catalog if p["configured"]), catalog[0])
    if not st.session_state["vision_provider"]:
        st.session_state["vision_provider"] = first_ready["id"]
        st.session_state["vision_model"] = first_ready["default_vision"]
    if not st.session_state["recipe_provider"]:
        st.session_state["recipe_provider"] = first_ready["id"]
        st.session_state["recipe_model"] = first_ready["default_recipe"]


init_state()
handle_openrouter_callback_if_present()

# ---------------------------------------------------------------------------
# Sidebar: Date / Demo Controls & OpenRouter Quick Connect
# ---------------------------------------------------------------------------

catalog = get_provider_catalog()
or_connected = bool(st.session_state.get("openrouter_api_key"))
or_live_models = fetch_openrouter_models() if or_connected else []

with st.sidebar:
    st.markdown("### 🥬 Grocery AI")
    st.caption("USDA FoodKeeper shelf-life tracker · Open AI model support")
    st.divider()

    # OpenRouter account status
    st.markdown("**AI Account**")
    if or_connected:
        acct = st.session_state.get("openrouter_account") or {}
        st.success(f"OpenRouter connected ({acct.get('label', 'Account')})")
        if acct.get("limit_remaining") is not None:
            st.caption(f"Remaining credits: ${float(acct['limit_remaining']):.2f}")
        if st.button("Disconnect OpenRouter", use_container_width=True):
            st.session_state["openrouter_api_key"] = None
            st.session_state["openrouter_account"] = None
            first_ready = next((p for p in get_provider_catalog() if p["configured"]), catalog[0])
            st.session_state["vision_provider"] = first_ready["id"]
            st.session_state["vision_model"] = first_ready["default_vision"]
            st.session_state["recipe_provider"] = first_ready["id"]
            st.session_state["recipe_model"] = first_ready["default_recipe"]
            st.rerun()
    else:
        st.link_button(
            "Connect with OpenRouter (300+ models)",
            create_openrouter_auth_url(),
            type="primary",
            use_container_width=True,
        )
        st.caption("Sign in with your OpenRouter account to use Claude, GPT-4o, Gemini, Llama, Qwen & more.")

    st.caption(
        f"Vision: `{st.session_state['vision_provider']} · {st.session_state['vision_model']}`"
    )
    st.caption(
        f"Recipes: `{st.session_state['recipe_provider']} · {st.session_state['recipe_model']}`"
    )

    st.divider()
    st.markdown(f"**Today:** {nice_date(today_iso())}")
    if st.session_state["sim_today"]:
        st.caption("Simulated date active")

    if st.session_state["demo"]:
        c1, c2 = st.columns(2)
        if c1.button("+1 day", use_container_width=True):
            st.session_state["sim_today"] = add_days(today_iso(), 1)
            st.rerun()
        if c2.button("+3 days", use_container_width=True):
            st.session_state["sim_today"] = add_days(today_iso(), 3)
            st.rerun()
        if st.session_state["sim_today"]:
            if st.button("Reset to real date", use_container_width=True):
                st.session_state["sim_today"] = None
                st.rerun()

# Show OAuth completion banner if just returned from OpenRouter
if "oauth_notice" in st.session_state:
    kind, msg = st.session_state.pop("oauth_notice")
    if kind == "success":
        st.success(msg)
    else:
        st.error(msg)


# ---------------------------------------------------------------------------
# Reusable inline model picker widget
# ---------------------------------------------------------------------------


def render_model_selector(task: str, key_prefix: str) -> tuple[str, str, bool]:
    prov_key = f"{task}_provider"
    mod_key = f"{task}_model"
    is_vision = task == "vision"

    cur_prov = st.session_state[prov_key]
    prov_ids = [p["id"] for p in catalog]
    if cur_prov not in prov_ids:
        cur_prov = prov_ids[0]

    def fmt_prov(pid: str) -> str:
        p = next(x for x in catalog if x["id"] == pid)
        if p["id"] == "openrouter" and or_connected:
            return f"{p['name']} (Connected)"
        return f"{p['name']} (Ready)" if p["configured"] else f"{p['name']} (Not configured)"

    c1, c2, c3 = st.columns([1.2, 1.8, 1.5])
    chosen_prov = c1.selectbox(
        "Provider",
        options=prov_ids,
        index=prov_ids.index(cur_prov),
        format_func=fmt_prov,
        key=f"{key_prefix}_prov_sel",
    )
    prov_obj = next(x for x in catalog if x["id"] == chosen_prov)

    if chosen_prov != st.session_state[prov_key]:
        st.session_state[prov_key] = chosen_prov
        st.session_state[mod_key] = (
            prov_obj["default_vision"] if is_vision else prov_obj["default_recipe"]
        )

    raw_models = or_live_models if (chosen_prov == "openrouter" and or_live_models) else prov_obj["models"]
    filtered = [m for m in raw_models if m["vision"]] if is_vision else raw_models
    models_list = filtered or raw_models

    search_q = ""
    if chosen_prov == "openrouter" and len(models_list) > 12:
        search_q = c3.text_input(
            "Filter models",
            placeholder="claude, gpt-4o, gemini, free…",
            key=f"{key_prefix}_search",
        ).strip().lower()
        if search_q:
            models_list = [
                m
                for m in models_list
                if search_q in m["id"].lower()
                or search_q in m["label"].lower()
                or search_q in m["note"].lower()
            ] or models_list

    model_ids = [m["id"] for m in models_list[:150]]
    cur_model = st.session_state[mod_key]
    if cur_model not in model_ids:
        model_ids = [cur_model] + model_ids

    model_lookup = {m["id"]: f"{m['label']} ({m['note']})" for m in models_list}
    chosen_model = c2.selectbox(
        "Model",
        options=model_ids,
        index=model_ids.index(cur_model),
        format_func=lambda mid: model_lookup.get(mid, mid),
        key=f"{key_prefix}_mod_sel",
    )
    st.session_state[mod_key] = chosen_model

    if not search_q and not (chosen_prov == "openrouter" and len(raw_models) > 12):
        custom_override = c3.text_input(
            "Or custom model ID",
            value=chosen_model,
            key=f"{key_prefix}_custom_id",
        ).strip()
        if custom_override:
            st.session_state[mod_key] = custom_override
            chosen_model = custom_override

    return chosen_prov, chosen_model, bool(prov_obj["configured"])


# ---------------------------------------------------------------------------
# Main 5-Tab Interface
# ---------------------------------------------------------------------------

active_items = sorted(
    [i for i in st.session_state["items"] if i["status"] == "active"],
    key=lambda i: diff_days(i["expires"], today_iso()),
)
urgent_items = [i for i in active_items if diff_days(i["expires"], today_iso()) <= 2]

tab_fridge, tab_scan, tab_recipes, tab_waste, tab_settings = st.tabs(
    [
        f"Fridge ({len(active_items)})" if active_items else "Fridge",
        "Scan Receipt",
        "Recipes",
        "Waste Tracker",
        "Settings & AI Models",
    ]
)

# ========================== TAB 1: FRIDGE ==========================
with tab_fridge:
    t_iso = today_iso()
    if not active_items:
        st.subheader("Your fridge is empty")
        st.write(
            "Head to the **Scan Receipt** tab to upload a grocery receipt photo or test one of the 3 built-in golden-set samples."
        )
    else:
        left_col, right_col = st.columns([1.6, 1.0], gap="large")

        with left_col:
            total_val = sum(float(i["price"]) for i in active_items)
            st.subheader("Eat this first")
            st.caption(
                f"{len(urgent_items)} need attention · {len(active_items)} items · {fmt_money(total_val)} · "
                "Sorted by shortest USDA FoodKeeper storage range."
            )

            fc1, fc2 = st.columns([1, 1.4])
            zone_filter = fc1.segmented_control(
                "Storage",
                options=["All", "Fridge", "Pantry", "Freezer"],
                default="All",
                label_visibility="collapsed",
            )
            search_txt = fc2.text_input(
                "Search fridge",
                placeholder="Search items or store…",
                label_visibility="collapsed",
            ).strip().lower()

            visible = [
                i
                for i in active_items
                if (zone_filter in (None, "All") or i["storage"] == zone_filter.lower())
                and (not search_txt or search_txt in i["name"].lower() or search_txt in i["store"].lower())
            ]

            for item in visible:
                d = diff_days(item["expires"], t_iso)
                emo, _ = food_look(item.get("fkId"), item["name"])
                color = "🔴" if d <= 2 else "🟠" if d <= 5 else "🟢"
                src_txt = (
                    f"USDA: {range_text(item.get('range'))}"
                    if item["source"] == "usda"
                    else "date from package"
                    if item["source"] == "label"
                    else "suggested date, check package"
                )
                partial_txt = " · some eaten" if item.get("partial") else ""

                with st.container(border=True):
                    r1, r2, r3, r4 = st.columns([3.5, 0.9, 1.0, 0.9])
                    r1.markdown(
                        f"**{emo} {item['name']}**{partial_txt}  \n"
                        f"{color} **{days_text(d)}** · {item['storage'].title()} · {fmt_money(item['price'])} · {src_txt}"
                    )
                    if r2.button("All eaten", key=f"eat_{item['id']}", use_container_width=True):
                        item["status"] = "eaten"
                        item["closedOn"] = t_iso
                        st.toast(f"Nice, {item['name']} marked as eaten")
                        st.rerun()
                    if r3.button("Ate some", key=f"some_{item['id']}", use_container_width=True):
                        item["partial"] = True
                        st.session_state["answered"].setdefault(t_iso, []).append(item["id"])
                        st.toast(f"Leftovers of {item['name']} stay in your fridge")
                        st.rerun()
                    if r4.button("Tossed", key=f"toss_{item['id']}", use_container_width=True):
                        item["status"] = "tossed"
                        item["closedOn"] = t_iso
                        st.toast(f"Tossed {item['name']}: {fmt_money(waste_of(item))} added to waste")
                        st.rerun()

        with right_col:
            # 2-Step Daily Check-in
            done_today = set(st.session_state["answered"].get(t_iso, []))
            due = [i for i in active_items if diff_days(i["expires"], t_iso) <= 2 and i["id"] not in done_today]
            if due:
                with st.container(border=True):
                    step = st.session_state["checkin_step"]
                    st.markdown(f"**Daily check-in · Step {step} of 2**")
                    if step == 1:
                        st.markdown("#### What did you eat?")
                        for i in due:
                            emo, _ = food_look(i.get("fkId"), i["name"])
                            choice = st.radio(
                                f"{emo} {i['name']}",
                                options=["Not yet", "All of it", "Some left"],
                                index=["Not yet", "All of it", "Some left"].index(
                                    st.session_state["checkin_eaten"].get(i["id"], "Not yet")
                                ),
                                horizontal=True,
                                key=f"ci1_{i['id']}",
                            )
                            st.session_state["checkin_eaten"][i["id"]] = choice
                        if st.button("Next →", type="primary", use_container_width=True):
                            st.session_state["checkin_step"] = 2
                            st.rerun()
                    else:
                        st.markdown("#### What did you toss?")
                        remaining = [
                            i for i in due if st.session_state["checkin_eaten"].get(i["id"]) != "All of it"
                        ]
                        tossed_picks: set[str] = set()
                        if not remaining:
                            st.success("You ate all of it. Nice!")
                        else:
                            for i in remaining:
                                emo, _ = food_look(i.get("fkId"), i["name"])
                                suffix = " (the rest of it)" if i.get("partial") or st.session_state["checkin_eaten"].get(i["id"]) == "Some left" else ""
                                if st.checkbox(f"{emo} {i['name']}{suffix}", key=f"ci2_{i['id']}"):
                                    tossed_picks.add(i["id"])
                        bc1, bc2 = st.columns(2)
                        if bc1.button("← Back", use_container_width=True):
                            st.session_state["checkin_step"] = 1
                            st.rerun()
                        if bc2.button("Done", type="primary", use_container_width=True):
                            for i in due:
                                ate_choice = st.session_state["checkin_eaten"].get(i["id"], "Not yet")
                                if ate_choice == "All of it":
                                    i["status"] = "eaten"
                                    i["closedOn"] = t_iso
                                else:
                                    if ate_choice == "Some left":
                                        i["partial"] = True
                                    if i["id"] in tossed_picks:
                                        i["status"] = "tossed"
                                        i["closedOn"] = t_iso
                                    else:
                                        st.session_state["answered"].setdefault(t_iso, []).append(i["id"])
                            st.session_state["checkin_step"] = 1
                            st.session_state["checkin_eaten"] = {}
                            st.toast("Daily check-in saved")
                            st.rerun()

            # Coming up (3–5 days left)
            snoozed = set(st.session_state["snoozed"].get(t_iso, []))
            coming = [
                i
                for i in active_items
                if stage_of(diff_days(i["expires"], t_iso)) == "expiring" and i["id"] not in snoozed
            ]
            if coming:
                with st.container(border=True):
                    st.markdown(f"**Coming up · {len(coming)} expiring in 3–5 days**")
                    for i in coming:
                        emo, _ = food_look(i.get("fkId"), i["name"])
                        st.write(f"{emo} **{i['name']}** — {diff_days(i['expires'], t_iso)}d left")
                    if st.button("Dismiss reminders for today", use_container_width=True):
                        st.session_state["snoozed"].setdefault(t_iso, []).extend([i["id"] for i in coming])
                        st.rerun()

            # Fun fact card
            fact_pairs = [(i, txt) for i in active_items for txt in facts_for(i)]
            if fact_pairs:
                idx = st.session_state["fact_idx"] % len(fact_pairs)
                f_item, f_text = fact_pairs[idx]
                emo, _ = food_look(f_item.get("fkId"), f_item["name"])
                with st.container(border=True):
                    st.markdown(f"**Fun fact** ({idx + 1} / {len(fact_pairs)})")
                    st.write(f"{emo} **{f_item['name']}** — {f_text}")
                    fc_prev, fc_next = st.columns(2)
                    if fc_prev.button("‹ Previous", use_container_width=True):
                        st.session_state["fact_idx"] = (idx - 1) % len(fact_pairs)
                        st.rerun()
                    if fc_next.button("Next ›", use_container_width=True):
                        st.session_state["fact_idx"] = (idx + 1) % len(fact_pairs)
                        st.rerun()


# ========================== TAB 2: SCAN RECEIPT ==========================
with tab_scan:
    scan_state = st.session_state.get("scan")

    if scan_state and scan_state.get("phase") == "review":
        purchase_date = today_iso() if scan_state.get("dateToday") else scan_state.get("purchase", today_iso())
        acc = scan_state.get("accuracy")
        if acc:
            with st.container(border=True):
                st.markdown(f"**Golden-set test · Sample {scan_state['sampleId']}** (`{scan_state.get('model', '')}`)")
                m1, m2, m3, m4 = st.columns(4)
                m1.metric("Food items found", acc["summary"]["itemsFound"])
                m2.metric("Correct USDA match", acc["summary"]["usdaMatch"])
                m3.metric("Wrong items added", acc["summary"]["wrongAdds"])
                m4.metric("Time to read", f"{scan_state.get('seconds', 0)}s")
                if acc["misses"] or acc["wrongMatch"] or acc["falseAdds"]:
                    with st.expander("What the AI got wrong", expanded=True):
                        for m in acc["misses"]:
                            st.write(f"- Missed: {m}")
                        for w in acc["wrongMatch"]:
                            st.write(f"- Match: {w}")
                        for f in acc["falseAdds"]:
                            st.write(f"- Should not be added: {f}")
                else:
                    st.success("Perfect read on this receipt! Logged in Settings › Test log.")

        st.subheader("Check the list before saving")
        st.caption(
            f"{scan_state.get('store', 'Unknown store')} · Purchase date: {nice_date(purchase_date)} · "
            f"Source: {scan_state.get('model', '')}"
        )

        fk_options = [None] + list(range(len(FK)))
        fk_label = lambda idx: "— No USDA match —" if idx is None else f"{FK[idx][0]} ({FK[idx][1]})"

        rows = scan_state["rows"]
        for r in rows:
            with st.container(border=True):
                c_inc, c_name, c_price = st.columns([0.5, 2.8, 1.0])
                r["include"] = c_inc.checkbox(
                    "Keep",
                    value=r["include"],
                    key=f"rev_inc_{r['k']}",
                    label_visibility="collapsed",
                )
                r["name"] = c_name.text_input(
                    f"Receipt: {r['line']}" + (f" · skipped ({r['reason']})" if not r["include"] and r.get("reason") else ""),
                    value=r["name"],
                    key=f"rev_nm_{r['k']}",
                )
                r["price"] = c_price.number_input(
                    "Price ($)",
                    min_value=0.0,
                    step=0.01,
                    value=float(r["price"]),
                    key=f"rev_pr_{r['k']}",
                )

                if r["include"]:
                    c_fk, c_zone, c_date = st.columns([2.2, 1.0, 1.3])
                    new_fk = c_fk.selectbox(
                        "USDA FoodKeeper match",
                        options=fk_options,
                        index=fk_options.index(r["fkId"]) if r["fkId"] in fk_options else 0,
                        format_func=fk_label,
                        key=f"rev_fk_{r['k']}",
                    )
                    if new_fk != r["fkId"]:
                        r["fkId"] = new_fk
                        r["storage"] = best_zone(new_fk)
                    r["storage"] = c_zone.selectbox(
                        "Storage",
                        options=ZONES,
                        index=ZONES.index(r["storage"]),
                        format_func=str.title,
                        key=f"rev_st_{r['k']}",
                    )
                    exp = row_expiry(r, purchase_date)
                    if exp["source"] == "usda":
                        c_date.caption(
                            f"USDA ({range_text(exp['range'])}) → **use by {nice_date(exp['date'])}**"
                        )
                    else:
                        picked_d = c_date.date_input(
                            "Package date (check label)",
                            value=parse_iso(exp["date"]),
                            key=f"rev_dt_{r['k']}",
                        )
                        r["labelDate"] = picked_d.isoformat()

        included_rows = [r for r in rows if r["include"]]
        ac1, ac2 = st.columns([1.2, 1])
        if ac1.button(
            f"Add {len(included_rows)} item{'' if len(included_rows) == 1 else 's'} to my fridge",
            type="primary",
            disabled=not included_rows,
            use_container_width=True,
        ):
            for r in included_rows:
                exp = row_expiry(r, purchase_date)
                st.session_state["items"].append(
                    {
                        "id": str(uuid.uuid4()),
                        "name": r["name"],
                        "line": r["line"],
                        "store": scan_state.get("store", "Unknown store"),
                        "price": float(r["price"]),
                        "fkId": r["fkId"],
                        "storage": r["storage"],
                        "bought": purchase_date,
                        "expires": exp["date"],
                        "source": exp["source"],
                        "range": exp["range"],
                        "status": "active",
                    }
                )
            st.session_state["scan"] = None
            st.toast(f"Added {len(included_rows)} items to your fridge")
            st.rerun()

        if ac2.button("Start over", use_container_width=True):
            st.session_state["scan"] = None
            st.rerun()

    else:
        st.subheader("Scan a receipt")
        st.caption(
            "Choose any vision-capable AI model below, upload a receipt photo (or test a golden-set sample), and USDA FoodKeeper sets every use-by date."
        )
        v_prov, v_model, v_ready = render_model_selector("vision", "scan")

        up_col, prev_col = st.columns([1.4, 1.0], gap="large")
        with up_col:
            uploaded = st.file_uploader(
                "Upload a receipt photo (JPG, PNG, or WebP)",
                type=["jpg", "jpeg", "png", "webp"],
            )
            if uploaded is not None:
                st.session_state["scan"] = {
                    "phase": "ready",
                    "bytes": uploaded.getvalue(),
                    "mime": uploaded.type or "image/jpeg",
                    "sampleId": None,
                    "dateToday": False,
                }

            if SAMPLES:
                st.markdown("**Or test a golden-set sample receipt**")
                scols = st.columns(len(SAMPLES))
                for col, sample in zip(scols, SAMPLES):
                    with col:
                        if sample["img_path"]:
                            st.image(sample["img_path"], use_container_width=True)
                        if st.button(
                            f"{sample['id']} · {sample['short']}",
                            key=f"pick_sample_{sample['id']}",
                            use_container_width=True,
                        ):
                            img_bytes = Path(sample["img_path"]).read_bytes() if sample["img_path"] else b""
                            st.session_state["scan"] = {
                                "phase": "ready",
                                "bytes": img_bytes,
                                "mime": "image/jpeg",
                                "sampleId": sample["id"],
                                "dateToday": True,
                            }
                            st.rerun()
                        st.caption(sample["key"]["difficulty"])

            scan_state = st.session_state.get("scan")
            if not v_ready:
                st.warning(
                    "Connect your OpenRouter account in the sidebar (or configure a provider key in Streamlit Secrets) to read receipts with AI. "
                    "You can still demo any sample receipt using 'Fill from answer key'."
                )

            b1, b2 = st.columns(2)
            if b1.button(
                "Read receipt with AI",
                type="primary",
                disabled=not (scan_state and scan_state.get("bytes") and v_ready),
                use_container_width=True,
            ):
                t0 = time.time()
                with st.spinner(f"{v_model} is reading the receipt and matching USDA FoodKeeper…"):
                    try:
                        raw_text = invoke_ai(
                            provider=v_prov,
                            model=v_model,
                            prompt=build_receipt_prompt(),
                            image_bytes=scan_state["bytes"],
                            mime_type=scan_state.get("mime", "image/jpeg"),
                            json_mode=True,
                        )
                        parsed = extract_json(raw_text)
                        if not isinstance(parsed, dict) or not isinstance(parsed.get("items"), list):
                            raise ValueError("Unexpected JSON structure returned for receipt.")
                        rows = []
                        for k, it in enumerate(parsed["items"]):
                            fk_id = it.get("foodkeeper_id")
                            fk_id = fk_id if isinstance(fk_id, int) and 0 <= fk_id < len(FK) else None
                            storage = it.get("storage") if it.get("storage") in ZONES else best_zone(fk_id)
                            if fk_id is not None and storage != "freezer" and not zone_range(fk_id, storage):
                                storage = best_zone(fk_id)
                            rows.append(
                                {
                                    "k": k,
                                    "include": bool(it.get("is_food")),
                                    "line": str(it.get("line") or "")[:60],
                                    "name": str(it.get("name") or it.get("line") or "")[:60],
                                    "price": float(it.get("price") or 0),
                                    "reason": it.get("exclude_reason"),
                                    "fkId": fk_id,
                                    "storage": storage,
                                    "labelDate": "",
                                }
                            )
                        elapsed = max(1, round(time.time() - t0))
                        acc = score_against_key(scan_state["sampleId"], rows) if scan_state.get("sampleId") else None
                        if acc:
                            st.session_state["tests"].insert(
                                0,
                                {
                                    "When": datetime.now(timezone.utc).strftime("%b %d %H:%M"),
                                    "Receipt": f"Sample {scan_state['sampleId']}",
                                    "Model": f"{v_prov} · {v_model}",
                                    "Items found": acc["summary"]["itemsFound"],
                                    "USDA match": acc["summary"]["usdaMatch"],
                                    "Wrong adds": acc["summary"]["wrongAdds"],
                                    "Time": f"{elapsed}s",
                                },
                            )
                        p_date = str(parsed.get("purchase_date") or "")
                        if not re.match(r"^\d{4}-\d{2}-\d{2}$", p_date):
                            p_date = today_iso()
                        scan_state.update(
                            {
                                "phase": "review",
                                "store": str(parsed.get("store") or "Unknown store")[:60],
                                "purchase": p_date,
                                "rows": rows,
                                "model": f"{v_prov} · {v_model}",
                                "seconds": elapsed,
                                "accuracy": acc,
                            }
                        )
                        st.rerun()
                    except Exception as exc:
                        st.error(str(exc))

            if scan_state and scan_state.get("sampleId"):
                if b2.button("Fill from answer key (no AI)", use_container_width=True):
                    sample = next(s for s in SAMPLES if s["id"] == scan_state["sampleId"])
                    rows = []
                    k = 0
                    for f in sample["key"]["food_items"]:
                        fk_id = FK_INDEX_BY_NAME.get(f["foodkeeper"].lower())
                        rows.append(
                            {
                                "k": k,
                                "include": True,
                                "line": f["receipt_line"],
                                "name": f["name"],
                                "price": float(f["price"]),
                                "reason": None,
                                "fkId": fk_id,
                                "storage": best_zone(fk_id),
                                "labelDate": "",
                            }
                        )
                        k += 1
                    for x in sample["key"]["should_be_excluded"]:
                        rows.append(
                            {
                                "k": k,
                                "include": False,
                                "line": x["receipt_line"],
                                "name": x["receipt_line"],
                                "price": 0.0,
                                "reason": x["why_excluded"],
                                "fkId": None,
                                "storage": "fridge",
                                "labelDate": "",
                            }
                        )
                        k += 1
                    scan_state.update(
                        {
                            "phase": "review",
                            "store": sample["key"]["store"],
                            "purchase": sample["key"]["purchase_iso"],
                            "rows": rows,
                            "model": "Answer key (simulated)",
                            "seconds": 0,
                            "accuracy": None,
                        }
                    )
                    st.rerun()

        with prev_col:
            st.markdown("**Selected receipt preview**")
            scan_state = st.session_state.get("scan")
            if scan_state and scan_state.get("bytes"):
                img = Image.open(io.BytesIO(scan_state["bytes"]))
                st.image(img, use_container_width=True)
                if scan_state.get("sampleId"):
                    scan_state["dateToday"] = st.checkbox(
                        f"Demo: treat today ({nice_date(today_iso())}) as the purchase date",
                        value=scan_state.get("dateToday", True),
                    )
            else:
                st.info("Upload a receipt photo or pick Sample A, B, or C to preview it here.")


# ========================== TAB 3: RECIPES ==========================
with tab_recipes:
    st.subheader("Cook with what expires first")
    st.caption(
        f"Diet: {', '.join(st.session_state['diets']) if st.session_state['diets'] else 'No restrictions'}"
        + (f" · Avoid: {st.session_state['dislikes']}" if st.session_state["dislikes"] else "")
    )
    r_prov, r_model, r_ready = render_model_selector("recipe", "rec")

    if not active_items:
        st.info("Your fridge is empty. Scan a receipt first to get personalized recipes.")
    else:
        t_iso = today_iso()
        top5 = " · ".join(
            f"**{i['name']}** ({days_text(diff_days(i['expires'], t_iso))})" for i in active_items[:5]
        )
        st.markdown(f"Prioritizing: {top5}")

        rc1, rc2 = st.columns([1, 1])
        run_normal = rc1.button("Suggest 3 recipes", type="primary", disabled=not r_ready, use_container_width=True)
        run_fresh = rc2.button(
            "Try different recipes",
            disabled=not (r_ready and st.session_state.get("recipes")),
            use_container_width=True,
        )

        if run_normal or run_fresh:
            indexed_active = [
                (idx, it) for idx, it in enumerate(st.session_state["items"]) if it["status"] == "active"
            ]
            indexed_active.sort(key=lambda pair: diff_days(pair[1]["expires"], t_iso))
            prompt = build_recipe_prompt(
                indexed_active[:5],
                indexed_active[5:],
                st.session_state["diets"],
                st.session_state["dislikes"],
                fresh=run_fresh,
            )
            with st.spinner(f"{r_model} is planning 3 quick meals…"):
                try:
                    raw = invoke_ai(provider=r_prov, model=r_model, prompt=prompt, json_mode=True)
                    parsed = extract_json(raw)
                    arr = parsed if isinstance(parsed, list) else (parsed.get("recipes") if isinstance(parsed, dict) else None)
                    if not isinstance(arr, list):
                        raise ValueError("Recipe response was not a list.")
                    st.session_state["recipes"] = arr[:3]
                    st.session_state["recipes_model"] = f"{r_prov} · {r_model}"
                except Exception as exc:
                    st.error(str(exc))

        if st.session_state.get("recipes"):
            active_by_idx = {
                idx: it for idx, it in enumerate(st.session_state["items"]) if it["status"] == "active"
            }
            cols = st.columns(len(st.session_state["recipes"]))
            for idx, (col, rec) in enumerate(zip(cols, st.session_state["recipes"])):
                with col, st.container(border=True):
                    title = str(rec.get("title") or "Recipe")
                    mins = rec.get("minutes")
                    st.markdown(f"#### {title}" + (f" · `{mins} min`" if mins else ""))
                    if rec.get("why"):
                        st.caption(rec["why"])

                    uses = [int(x) for x in rec.get("uses", []) if isinstance(x, (int, float))]
                    matched = [active_by_idx[i]["name"] for i in uses if i in active_by_idx]
                    st.markdown(f"**From fridge:** {', '.join(matched) if matched else 'None matched'}")
                    staples = rec.get("pantry_staples") or []
                    if staples:
                        st.markdown(f"**Pantry:** {', '.join(map(str, staples))}")

                    flags = diet_flags(rec, active_by_idx, st.session_state["diets"])
                    if flags:
                        st.error("Check before cooking: this recipe " + "; ".join(flags) + ".")

                    for s_idx, step in enumerate(rec.get("steps", [])[:8], start=1):
                        st.write(f"{s_idx}. {step}")

                    ck1, ck2 = st.columns(2)
                    if ck1.button("Cooked (all used)", key=f"cook_all_{idx}", type="primary", use_container_width=True):
                        for i in uses:
                            if i in active_by_idx:
                                active_by_idx[i]["status"] = "eaten"
                                active_by_idx[i]["closedOn"] = t_iso
                        st.session_state["recipes"].pop(idx)
                        st.toast("Enjoy! Used items marked as eaten.")
                        st.rerun()
                    if ck2.button("Cooked (leftovers)", key=f"cook_some_{idx}", use_container_width=True):
                        for i in uses:
                            if i in active_by_idx:
                                active_by_idx[i]["partial"] = True
                                st.session_state["answered"].setdefault(t_iso, []).append(active_by_idx[i]["id"])
                        st.session_state["recipes"].pop(idx)
                        st.toast("Enjoy! Leftovers stay in your fridge.")
                        st.rerun()

            st.caption(
                f"Recipes by `{st.session_state.get('recipes_model', '')}`. Always check ingredients for allergies."
            )


# ========================== TAB 4: WASTE TRACKER ==========================
with tab_waste:
    t_iso = today_iso()
    closed = [
        i
        for i in st.session_state["items"]
        if i["status"] != "active" and i.get("closedOn") and diff_days(t_iso, i["closedOn"]) < 30
    ]
    tossed = [i for i in closed if i["status"] == "tossed"]
    eaten = [i for i in closed if i["status"] == "eaten"]
    tossed_val = sum(waste_of(i) for i in tossed)
    eaten_val = sum(float(i["price"]) - waste_of(i) for i in closed)
    pct_eaten = f"{round(100 * eaten_val / (eaten_val + tossed_val))}%" if (eaten_val + tossed_val) > 0 else "–"

    st.subheader("Money wasted · last 30 days")
    k1, k2, k3 = st.columns(3)
    k1.metric("Money wasted", fmt_money(tossed_val))
    k2.metric("Value eaten", fmt_money(eaten_val), f"{len(eaten)} items")
    k3.metric("Finished food eaten (by value)", pct_eaten)

    if tossed:
        by_cat: dict[str, float] = {}
        for i in tossed:
            fk_id = i.get("fkId")
            cat = FK[fk_id][1].split(" / ")[-1] if fk_id is not None and 0 <= fk_id < len(FK) else "Other"
            by_cat[cat] = by_cat.get(cat, 0.0) + waste_of(i)

        st.markdown("#### Where the money went")
        st.bar_chart(by_cat)

        st.markdown("#### Tossed items")
        for i in tossed:
            emo, _ = food_look(i.get("fkId"), i["name"])
            part = " · some eaten first" if i.get("partial") else ""
            st.write(
                f"{emo} **{i['name']}** — {fmt_money(waste_of(i))} ({i['store']} · tossed {nice_date(i['closedOn'])}{part})"
            )
    else:
        st.info("No food tossed in the last 30 days. Keep using the daily check-in so your total stays honest.")


# ========================== TAB 5: SETTINGS & AI MODELS ==========================
with tab_settings:
    st.subheader("Open AI Providers & Model Settings")
    st.write(
        "Connect your own **OpenRouter** account in the sidebar to access 300+ models (Claude, GPT, Gemini, Llama, Qwen, Mistral), "
        "or configure direct provider keys in **Streamlit Secrets** (`.streamlit/secrets.toml`)."
    )

    tc1, tc2 = st.columns(2)
    with tc1, st.container(border=True):
        st.markdown("**Test Receipt Vision Model**")
        st.caption(f"`{st.session_state['vision_provider']} · {st.session_state['vision_model']}`")
        if st.button("Test vision model connection", use_container_width=True):
            t0 = time.time()
            try:
                reply = invoke_ai(
                    st.session_state["vision_provider"],
                    st.session_state["vision_model"],
                    "Reply with only the word OK.",
                )
                st.success(f"Connected in {round((time.time() - t0) * 1000)} ms ({reply.strip()[:30]})")
            except Exception as exc:
                st.error(str(exc))

    with tc2, st.container(border=True):
        st.markdown("**Test Recipe Model**")
        st.caption(f"`{st.session_state['recipe_provider']} · {st.session_state['recipe_model']}`")
        if st.button("Test recipe model connection", use_container_width=True):
            t0 = time.time()
            try:
                reply = invoke_ai(
                    st.session_state["recipe_provider"],
                    st.session_state["recipe_model"],
                    "Reply with only the word OK.",
                )
                st.success(f"Connected in {round((time.time() - t0) * 1000)} ms ({reply.strip()[:30]})")
            except Exception as exc:
                st.error(str(exc))

    st.dataframe(
        [
            {
                "Provider": p["name"],
                "Protocol": p["protocol"],
                "Status": "Connected (OAuth)" if p["id"] == "openrouter" and or_connected else ("Ready" if p["configured"] else "Not configured"),
                "Configuration": p["secret"],
            }
            for p in catalog
        ],
        use_container_width=True,
        hide_index=True,
    )

    st.divider()
    st.subheader("Diet & Preferences")
    st.session_state["diets"] = st.multiselect(
        "Dietary profile (enforced in recipes + software safety checks)",
        options=DIETS,
        default=st.session_state["diets"],
    )
    st.session_state["dislikes"] = st.text_input(
        "Foods you never want in recipes",
        value=st.session_state["dislikes"],
        placeholder="e.g. mushrooms, cilantro",
        max_chars=120,
    )

    st.divider()
    st.subheader("Golden-Set Test Log")
    if st.session_state["tests"]:
        st.dataframe(st.session_state["tests"], use_container_width=True, hide_index=True)
        if st.button("Clear test log"):
            st.session_state["tests"] = []
            st.rerun()
    else:
        st.caption("Read Sample A, B, or C with any AI model to log accuracy and speed comparisons here.")

    st.divider()
    st.subheader("Demo Mode & Data")
    st.session_state["demo"] = st.checkbox(
        "Show +1 day and +3 days buttons in the sidebar for testing",
        value=st.session_state["demo"],
    )
    if not st.session_state["demo"]:
        st.session_state["sim_today"] = None

    if st.button("Delete all session data", type="secondary"):
        for k in ("items", "answered", "snoozed", "tests", "scan", "recipes", "sim_today"):
            st.session_state[k] = [] if k in ("items", "tests") else ({} if k in ("answered", "snoozed") else None)
        st.toast("All session data cleared")
        st.rerun()
