# Screen Translator: subtitles for sound. One Python process while sound subtitles are on.
# Listens to what the PC plays (or a microphone), cuts it into phrases on pauses and recognizes
# them locally with faster-whisper. Prints JSON lines:
#   {"ready": true, "device": "..."}
#   {"partial": "...", "id": 3}               the phrase so far, while it is still being said
#   {"text": "...", "lang": "en", "id": 3, "age": 900}  the finished phrase; age — ms since its speech ended
#   {"error": "..."}
# stdin: JSON lines {"duck": 0.3} — other programs this loud while the dub speaks, {"duck": 1} — back.
# Closing stdin stops everything (and gives the volume back).
# argv: model_dir model_name source(speakers|mic|<device name>) language(auto|en|ja|...) threads
import json, sys, threading, time, queue, warnings

warnings.filterwarnings("ignore")
RATE = 16000
BLOCK = RATE // 10          # 0.1 s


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

    def listen():
        # pause-based cutting: a phrase starts above the noise floor and ends after 0.6 s of quiet or 12 s
        floor, buf, quiet, talking, last_partial, pid = 0.003, [], 0, False, 0.0, 0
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
                    if quiet >= 6 or secs >= 12:
                        # the speech itself ended before the quiet that closed the phrase
                        phrases.put(("final", pid, np.concatenate(buf), time.time() - quiet / 10))
                        talking, buf, quiet = False, [], 0
                    elif secs >= 2 and time.time() - last_partial > 1.5 and phrases.empty():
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
        ducker.set(1)
        stop.set()
        phrases.put(None)

    threading.Thread(target=commands, daemon=True).start()

    while True:
        job = phrases.get()
        if job is None:
            break
        kind, pid, audio, ended = job
        if kind == "partial" and not phrases.empty():
            continue      # the finished phrase is already waiting; skip the draft
        try:
            segs, info = model.transcribe(audio, language=None if lang == "auto" else lang, beam_size=1,
                                          condition_on_previous_text=False, vad_filter=False, without_timestamps=True)
            parts = [s for s in segs if s.no_speech_prob < 0.6 and s.avg_logprob > -1.0]
            text = " ".join(s.text.strip() for s in parts).strip()
        except Exception as e:
            out(error="распознавание: %s" % e)
            continue
        if junk(text):
            continue
        if kind == "partial":
            out(partial=text, id=pid)
        else:
            out(text=text, lang=info.language, id=pid, age=int((time.time() - ended) * 1000))


if __name__ == "__main__":
    main()
