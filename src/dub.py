# Screen & Sound Translator: the dubbing voice (Silero). One Python process while dubbing is on.
# Uses the Silero model that Clear Voice / Silero Voices already installed, or the one this plugin installs
# in the same shared place. Reads JSON lines:  {"id": 1, "text": "...", "speaker": "baya", "rate": "medium", "play": true}
# Answers:  {"ready": true, "speakers": [...]}  /  {"id": 1, "ms": 2300}  /  {"id": 1, "error": "..."}
# The phrase is written to a WAV file and played without waiting; "ms" says how long it sounds.
import json, os, re, sys, tempfile, time, traceback, wave

SR = 48000


def out(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def chunks(text, limit=800):
    parts, cur = [], ""
    for s in re.split(r"(?<=[.!?…])\s+", text):
        if len(cur) + len(s) + 1 > limit and cur:
            parts.append(cur)
            cur = s
        else:
            cur = (cur + " " + s).strip()
    if cur:
        parts.append(cur)
    return parts


def main():
    import torch
    import winsound
    torch.set_num_threads(max(1, min(4, (torch.get_num_threads() or 4))))
    model = torch.package.PackageImporter(sys.argv[1]).load_pickle("tts_models", "model")
    model.to("cpu")
    out({"ready": True, "speakers": list(getattr(model, "speakers", []))})
    gap = torch.zeros(int(SR * 0.12))
    folder = tempfile.mkdtemp(prefix="st-dub-")
    turn = 0
    for line in sys.stdin:
        try:
            req = json.loads(line)
        except Exception:
            continue
        rid = req.get("id")
        if req.get("stop"):
            winsound.PlaySound(None, 0)
            continue
        try:
            pieces = []
            rate = req.get("rate", "medium")
            for part in chunks(str(req.get("text", ""))):
                if not re.search(r"[А-Яа-яЁё]", part):
                    continue
                if rate == "medium":
                    audio = model.apply_tts(text=part, speaker=req["speaker"], sample_rate=SR, put_accent=True, put_yo=True)
                else:
                    audio = model.apply_tts(ssml_text=f'<speak><prosody rate="{rate}">{part}</prosody></speak>', speaker=req["speaker"], sample_rate=SR)
                if pieces:
                    pieces.append(gap)
                pieces.append(audio)
            if not pieces:
                out({"id": rid, "ms": 0})
                continue
            wav = torch.cat(pieces)
            pcm = (wav.clamp(-1, 1) * 32767).to(torch.int16).numpy().tobytes()
            turn = (turn + 1) % 4          # the file being played is never overwritten
            path = os.path.join(folder, "phrase%d.wav" % turn)
            with wave.open(path, "wb") as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm)
            if req.get("play", True):
                winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_NODEFAULT)
            out({"id": rid, "ms": int(len(wav) * 1000 / SR)})
        except Exception as e:
            out({"id": rid, "error": "%s: %s" % (type(e).__name__, e)})
            traceback.print_exc(file=sys.stderr)


if __name__ == "__main__":
    main()
