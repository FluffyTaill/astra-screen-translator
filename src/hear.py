# Screen Translator: subtitles for sound. One Python process while sound subtitles are on.
# Listens to what the PC plays (or a microphone), cuts it into phrases on pauses and recognizes
# them locally with faster-whisper. Prints JSON lines:
#   {"ready": true, "device": "..."}
#   {"partial": "...", "id": 3}               the phrase so far, while it is still being said
#   {"text": "...", "lang": "en", "id": 3, "age": 900}  the finished phrase; age — ms since its speech ended
#   {"error": "..."}
# stdin: JSON lines {"duck": 0.3} — other programs this loud while the dub speaks, {"duck": 1} — back.
#   {"hold": true} — stop listening and forget the phrase under way (the dub is speaking: its own
#   voice must not be heard as speech), {"hold": false} — listen again, from a clean start.
#   {"quiet": 7, "wait": 6000, "gap": 700, "max": 30000} — answer {"quiet": 7} once the sound has
#   started and then stayed quiet for `gap` ms (or nothing sounded for `wait` ms, or `max` passed).
# Closing stdin stops everything (and gives the volume back).
# argv: model_dir model_name source(speakers|mic|<device name>) language(auto|en|ja|...) threads
import json, sys, threading, time, queue, warnings

warnings.filterwarnings("ignore")
RATE = 16000
BLOCK = RATE // 10          # 0.1 s
VAD_CHUNKS = 24             # the voice detector looks at the last 24 × 32 ms
MAX_SECS = 10               # a phrase longer than this is cut (one long speech without pauses)


def out(**m):
    sys.stdout.write(json.dumps(m, ensure_ascii=False) + "\n")
    sys.stdout.flush()


# Whisper's well-known inventions on silence and music: credits of subtitle groups, «thanks for watching»
JUNK = ("субтитры", "редактор субтитров", "продолжение следует", "спасибо за просмотр", "thanks for watching",
        "thank you for watching", "subscribe", "amara.org", "ご視聴ありがとう", "字幕", "www.")


def junk(t):
    s = t.strip().lower()
    return not s or len(s) < 2 or any(j in s for j in JUNK) or set(s) <= set(" .,!?-…♪")


# Ducking: while the translation is spoken, other programs (browser, player) play quieter. Their own
# volume is remembered and given back. The dub voice (python, PowerShell, Astra) is left alone.
KEEP = ("python", "pythonw", "powershell", "astra", "astraui", "astra-vox-sidecar", "astra-avatar-engine", "node")


class Ducker:
    def __init__(self):
        self.saved = {}
        self.ok = True

    def set(self, level):
        try:
            from pycaw.pycaw import AudioUtilities
        except Exception:
            self.ok = False
            return
        try:
            for s in AudioUtilities.GetAllSessions():
                p = s.Process
                if not p:
                    continue
                name = p.name().lower().rsplit(".", 1)[0]
                if name in KEEP:
                    continue
                v = s.SimpleAudioVolume
                key = s.ProcessId
                if level >= 1:
                    if key in self.saved:
                        v.SetMasterVolume(self.saved.pop(key), None)
                else:
                    if key not in self.saved:
                        self.saved[key] = v.GetMasterVolume()
                    v.SetMasterVolume(max(0.0, min(1.0, self.saved[key] * level)), None)
        except Exception as e:
            out(warn="приглушение: %s" % e)


def main():
    model_dir, model_name, source, lang, threads = sys.argv[1:6]
    try:
        import numpy as np
        import soundcard as sc
        from faster_whisper import WhisperModel
    except Exception as e:
        out(error="не хватает библиотек: %s" % e)
        return
    try:
        model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=int(threads), download_root=model_dir)
    except Exception as e:
        out(error="модель не загрузилась: %s" % e)
        return

    try:
        if source == "speakers":
            dev = sc.get_microphone(sc.default_speaker().name, include_loopback=True)
        elif source == "mic":
            dev = sc.default_microphone()
        else:
            dev = sc.get_microphone(source, include_loopback=True)
    except Exception as e:
        out(error="звуковое устройство не найдено: %s" % e)
        return

    phrases = queue.Queue()
    stop = threading.Event()
    # quiet: [id, started, deadline_for_sound, gap_blocks, heard, quiet_blocks, max_at, background]
    state = {"held": False, "quiet": [], "partials": True}

    def watch_quiet(rms):
        # "Loud" is measured against what was playing when the wait began (music, a call, Astra's own
        # sounds): otherwise a PC that is never silent would keep the video paused until the limit
        now = time.time()
        for q in list(state["quiet"]):
            qid, started, wait_until, gap, heard, still, max_at, bg = q
            if now - started < 0.3:
                q[7] = max(bg, rms)
                continue
            loud = rms > max(0.004, bg * 2.5 + 0.002)
            if loud:
                q[4], q[5] = True, 0
            else:
                q[5] += 1
            if (q[4] and q[5] >= gap) or (not q[4] and now >= wait_until) or now >= max_at:
                state["quiet"].remove(q)
                out(quiet=qid)

    # Voice detection (Silero VAD, shipped inside faster-whisper): tells a voice from music and noise.
    # Cutting phrases by loudness alone never ends a phrase in a video with background music: it ran to
    # the 12 s limit and the translation came very late. Without the detector, loudness is the fallback.
    try:
        from faster_whisper.vad import get_vad_model
        vad = get_vad_model()
        vad(np.zeros(512 * VAD_CHUNKS, dtype="float32"))
    except Exception:
        vad = None

    def listen():
        # a phrase starts with a voice (or, without the detector, above the noise floor) and ends after
        # 0.5 s without one, or at MAX_SECS
        floor, buf, quiet, talking, last_partial, pid = 0.003, [], 0, False, 0.0, 0
        ring = np.zeros(512 * VAD_CHUNKS, dtype="float32")
        try:
            with dev.recorder(samplerate=RATE, channels=1, blocksize=BLOCK) as rec:
                out(ready=True, device=dev.name)
                while not stop.is_set():
                    a = rec.record(numframes=BLOCK)
                    a = a.reshape(-1).astype("float32") if a.ndim == 1 else a.mean(axis=1).astype("float32")
                    rms = float(np.sqrt(np.mean(a * a)) + 1e-9)
                    if not talking:
                        floor = floor * 0.97 + rms * 0.03 if rms < floor * 4 else floor
                    loud = rms > max(0.006, floor * 3)
                    if vad is not None:
                        ring = np.concatenate([ring[len(a):], a])
                        try:
                            voice = float(vad(ring)[-4:].max())    # the last ~0.13 s, with 0.6 s before it as context
                            loud = rms > 0.002 and voice > (0.35 if talking else 0.5)
                        except Exception:
                            pass
                    if state["quiet"]:
                        watch_quiet(rms)
                    if state["held"]:
                        # the dub is speaking: nothing of it may become a phrase. What was said before
                        # it started is still a phrase of its own, if there is enough of it
                        if talking and len(buf) - quiet >= 10:
                            phrases.put(("final", pid, np.concatenate(buf), time.time() - quiet / 10))
                        talking, buf, quiet = False, [], 0
                        continue
                    if loud:
                        if not talking:
                            talking, buf, pid = True, list(buf[-3:]), pid + 1   # keep 0.3 s before the start
                        quiet = 0
                    elif talking:
                        quiet += 1
                    buf.append(a)
                    if not talking:
                        buf = buf[-3:]
                        continue
                    secs = len(buf) / 10
                    if quiet >= (5 if vad is not None else 6) or secs >= MAX_SECS:
                        # the speech itself ended before the quiet that closed the phrase
                        phrases.put(("final", pid, np.concatenate(buf), time.time() - quiet / 10))
                        talking, buf, quiet = False, [], 0
                    elif state["partials"] and secs >= 2 and time.time() - last_partial > 1.5 and phrases.empty():
                        last_partial = time.time()
                        phrases.put(("partial", pid, np.concatenate(buf), time.time()))
        except Exception as e:
            out(error="звук не читается: %s" % e)
        finally:
            stop.set()
            phrases.put(None)

    threading.Thread(target=listen, daemon=True).start()
    ducker = Ducker()

    def commands():
        try:
            import comtypes
            comtypes.CoInitialize()
        except Exception:
            pass
        for line in sys.stdin:
            try:
                m = json.loads(line)
            except Exception:
                continue
            if "duck" in m:
                ducker.set(float(m["duck"]))
            if "hold" in m:
                state["held"] = bool(m["hold"])
            if "partials" in m:
                state["partials"] = bool(m["partials"])
            if "quiet" in m:
                now = time.time()
                state["quiet"].append([m["quiet"], now, now + float(m.get("wait", 6000)) / 1000,
                                       max(1, int(float(m.get("gap", 700)) / 100)), False, 0, now + float(m.get("max", 30000)) / 1000, 0.0])
        ducker.set(1)
        stop.set()
        phrases.put(None)

    threading.Thread(target=commands, daemon=True).start()

    # Telling the language takes as long as the recognition itself: once it is known for sure, the
    # next phrases use it, and every few finished phrases (or after a minute) it is checked again
    known = {"lang": "", "until": 0.0, "left": 0}

    while True:
        job = phrases.get()
        if job is None:
            break
        kind, pid, audio, ended = job
        if kind == "partial" and (not phrases.empty() or not state["partials"]):
            continue      # the finished phrase is already waiting; skip the draft
        use = lang if lang != "auto" else (known["lang"] if known["lang"] and time.time() < known["until"] and known["left"] > 0 else None)
        try:
            segs, info = model.transcribe(audio, language=use, beam_size=1,
                                          condition_on_previous_text=False, vad_filter=False, without_timestamps=True)
            parts = [s for s in segs if s.no_speech_prob < 0.6 and s.avg_logprob > -1.0]
            text = " ".join(s.text.strip() for s in parts).strip()
        except Exception as e:
            out(error="распознавание: %s" % e)
            continue
        if lang == "auto" and kind == "final":
            if use is None and info.language_probability >= 0.7 and not junk(text):
                known.update(lang=info.language, until=time.time() + 60, left=6)
            elif use is not None:
                known["left"] -= 1
                if junk(text):
                    known["lang"] = ""    # nothing sensible in the remembered language: ask again
        if junk(text):
            continue
        if kind == "partial":
            out(partial=text, id=pid)
        else:
            out(text=text, lang=info.language, id=pid, age=int((time.time() - ended) * 1000))


if __name__ == "__main__":
    main()
