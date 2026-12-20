"""QA: transcribe a WAV with Gemini to check the TTS said exactly the script (no instructions read aloud)."""
import sys, json, base64, urllib.request
def transcribe(path, model=None):
    errs = []
    for m in ([model] if model else ["gemini-3.5-flash", "gemini-flash-latest", "gemini-3.6-flash", "gemini-3-flash-preview"]):
        try: return _t(path, m)
        except Exception as e: errs.append(f"{m}: {e}")
    raise RuntimeError("; ".join(errs))
def _t(path, model):
    b = base64.b64encode(open(path, "rb").read()).decode()
    body = {"contents": [{"parts": [{"inlineData": {"mimeType": "audio/wav", "data": b}},
            {"text": "Transcribe this audio verbatim. Output only the words spoken."}]}]}
    req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        json.dumps(body).encode(), {"content-type": "application/json", "x-goog-api-key": "dummy"})
    r = json.load(urllib.request.urlopen(req, timeout=60))
    return r["candidates"][0]["content"]["parts"][0]["text"].strip()
if __name__ == "__main__":
    for p in sys.argv[1:]: print(p.split('/')[-1], "|", transcribe(p))
