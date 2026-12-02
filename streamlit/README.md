# Grocery AI — Streamlit Edition

A standalone Python Streamlit version of **Grocery AI** that connects to any AI model via **OpenRouter OAuth PKCE** ("Connect with OpenRouter"), direct provider secrets (Google Gemini, OpenAI, Anthropic, Groq, Mistral), or a local OpenAI-compatible server (Ollama / LM Studio).

## Deploy to Streamlit Community Cloud (from your GitHub repo)

1. Copy the contents of this `streamlit/` folder into the root of your `ninaibarguenponce-design/grocery-ai` repository:
   - `app.py`
   - `requirements.txt`
   - `.streamlit/config.toml`
   *(Your repo already includes `data/foodkeeper_compact.json` and `samples/`, which `app.py` detects automatically.)*
2. Push to GitHub.
3. Go to [share.streamlit.io](https://share.streamlit.io), click **New app**, select your repository, and set **Main file path** to `app.py`.
4. *(Recommended)* In **App Settings → Secrets**, add:
   ```toml
   APP_URL = "https://your-app-name.streamlit.app"
   # Optional built-in fallback so visitors can try the app before signing in with OpenRouter:
   GEMINI_API_KEY = "your-gemini-key"
   ```
5. Click **Deploy**. Any visitor can click **Connect with OpenRouter** in the app to use their own account with 300+ models (Claude, GPT-4o, Gemini, Llama, Qwen, Mistral).

## Run locally (including with local Ollama models)

```bash
pip install -r requirements.txt
streamlit run app.py
```

To use a local open-weight vision model like **Qwen2.5-VL 7B** via Ollama:

```bash
ollama pull qwen2.5vl:7b
```

Then add to `.streamlit/secrets.toml`:

```toml
CUSTOM_AI_NAME = "Local Ollama"
CUSTOM_AI_BASE_URL = "http://localhost:11434/v1"
CUSTOM_AI_API_KEY = "ollama"
CUSTOM_AI_MODEL = "qwen2.5vl:7b"
```
