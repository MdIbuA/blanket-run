"""Generate voiceover lines with Gemini TTS (24 kHz mono PCM -> WAV)."""
import json, sys, base64, wave, os, urllib.request, time
MODEL = os.environ.get('TTS_MODEL', 'gemini-2.5-flash-preview-tts')
VOICE = os.environ.get('TTS_VOICE', 'Sulafat')
STYLE = ("Narrate in a warm, sincere, natural voice, like a documentary narrator, at a steady "
         "conversational pace (about 150 words per minute) with only brief pauses between sentences: ")
def tts(text, out):
    body = {"contents": [{"parts": [{"text": STYLE + text}]}],
            "generationConfig": {"responseModalities": ["AUDIO"],
              "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": VOICE}}}}}
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, json.dumps(body).encode(), {"content-type": "application/json", "x-goog-api-key": "dummy"})
            r = json.load(urllib.request.urlopen(req, timeout=180))
            pcm = base64.b64decode(r["candidates"][0]["content"]["parts"][0]["inlineData"]["data"])
            if pcm[:4] == b"RIFF":
                open(out, "wb").write(pcm); return
            with wave.open(out, "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000); w.writeframes(pcm)
            return
        except Exception as e:
            print("retry", out, e, file=sys.stderr); time.sleep(4 * (attempt + 1))
    raise SystemExit(f"failed {out}")
if __name__ == "__main__":
    lines = json.load(open(sys.argv[1])); outdir = sys.argv[2]; only = set(sys.argv[3:])
    os.makedirs(outdir, exist_ok=True)
    for l in lines:
        if only and l["id"] not in only: continue
        p = os.path.join(outdir, l["id"] + ".wav")
        if not os.path.exists(p): tts(l["text"], p); print("ok", l["id"])
