"""Generate the illustrative hook stills with Gemini image models. No people, no logos.
These are labelled 'Illustration' on screen; they are not photographs."""
import json, base64, sys, urllib.request, os, time
PROMPTS = {
 "h1_street": "Cinematic wide photograph-style shot of an empty old Delhi street on a foggy December night, warm sodium streetlights glowing through thick winter fog, shuttered shops, tangled overhead wires, wet asphalt reflections, deep blue and amber palette, no people, no text, no logos, 35mm film look, shallow haze, 16:9",
 "h2_hall": "Cinematic interior of a quiet Indian community hall at night, stacks of donated folded blankets and sealed plastic bundles on long tables and floor, a single warm tube light, cool blue moonlight from windows, no people, no text, no logos, soft film grain, 16:9",
 "h3_shelter": "Cinematic exterior of a modest temporary night shelter in Delhi made of portable cabins and a tarpaulin tent beside a road, warm light inside a doorway, cold blue fog outside, a few empty cots visible through the door, no people, no text, no signage, no logos, 16:9",
 "h4_road": "Cinematic shot of a Delhi flyover road at night in winter fog, long-exposure streaks of headlights and tail lights, distant city lights glowing, blue hour palette with amber accents, no people visible, no text, no logos, 16:9",
}
MODEL = os.environ.get("IMG_MODEL", "gemini-3-pro-image-preview")
def gen(name, prompt, out):
    body = {"contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": "16:9", "imageSize": "4K"}}}
    req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent",
        json.dumps(body).encode(), {"content-type": "application/json", "x-goog-api-key": "dummy"})
    r = json.load(urllib.request.urlopen(req, timeout=300))
    for p in r["candidates"][0]["content"]["parts"]:
        if "inlineData" in p:
            open(out, "wb").write(base64.b64decode(p["inlineData"]["data"])); return True
    print(name, "no image", json.dumps(r)[:300]); return False
if __name__ == "__main__":
    od = sys.argv[1]; os.makedirs(od, exist_ok=True)
    for k, v in PROMPTS.items():
        p = os.path.join(od, k + ".png")
        if os.path.exists(p): continue
        for t in range(3):
            try:
                if gen(k, v, p): print("ok", k); break
            except Exception as e: print("err", k, e); time.sleep(10)
