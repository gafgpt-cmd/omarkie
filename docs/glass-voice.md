# Glass voice (G21)

Local speech-to-text for the Glass overlay. One CLI hook; no network, no bundled model.

## Setup

```
OMARKIE_STT="voxtype transcribe {wav}"     # or any whisper CLI; {wav} is optional
OMARKIE_STT_KEY="Alt+V"                    # push-to-talk key; optional
OMARKIE_STT_LANG="auto"                    # or es, en, en-GB; optional
```

- Hook gets `OMARKIE_STT_AUDIO` = path to a 16 kHz mono 16-bit PCM WAV.
- Print the transcript on stdout; exit 0.
- Exit codes: 2 no speech, 3 bad audio, 4 missing model, 5 language, 64 config.
## Engine without setup (OM-160)

First match wins:

| Order | Source | Command |
|---|---|---|
| 1 | `OMARKIE_STT` | as set |
| 2 | `stt` file in app data | as saved |
| 3 | Omarchy dictation default (`~/.config/omarchy/defaults/dictation`) | voxtype: `voxtype transcribe {wav}`; superwhisper: only in offline mode |
| 4 | `whisper-cli` on PATH + a `ggml-*.bin` model in `$XDG_DATA_HOME/whisper.cpp/models` | `whisper-cli -nt -np -l {lang} -m <model> -f {wav}` (`{lang}` = chosen language, else auto) |

- Voice and the image-hook STT read the same resolver.
- voxtype header lines are stripped from the transcript.
- Preferences > Voice and media shows the engine in use.
- No engine: tray buttons, Media menu items and the bubble microphone stay visible, disabled, with a setup hint.
- voxtype's default model is English only; Spanish needs a multilingual model.

## Use

All record tools and Timeline sit in the pencil case **Media** menu (OM-161). Voice, Memo and Lecture also keep their own pencil-case buttons. Preferences > Voice and media > "Separate media buttons in the pencil case" adds a loose Timeline button.

| Surface | Action |
|---|---|
| Media > Voice to note | Click a paragraph to dictate; speech lands as a sticky there. |
| `Alt+V` | Hold to talk; a quick tap keeps listening, next tap stops. Escape cancels. |
| Media > Voice memo | Click a paragraph; audio + transcript become a magnet on the Media layer. |
| Media > Record lecture | One recording, split at pauses; Mark starts a section; Save writes one new note. |
| Media > Record lecture with camera / with screen | Same, plus video (camera, or a screen/window you pick). Save also opens a Timeline card for it. |
| Bubble mic | Fills the question only. X-ray and Send are unchanged. |

- Dictation and memos reset the tool to Select when recording ends, so the next click never records by accident.
- Memo transcript is indexed; `omarkie-axi find <word>` finds it.
- Audio lives in `.omarkie/assets/` (inside-vault mode) and never leaves the machine.

## Attach, transcribe, pin (OM-162, OM-163, OM-165)

| Surface | Action |
|---|---|
| Media > Timeline | Card for the audio/video in the note. None: pick a file. Two or more: asks which. |
| Media > Attach audio or video | Pick a file; card at the passage in view. Note text not touched. |
| Card > Transcribe / Media > Get transcript | File -> ffmpeg -> pause split -> speech engine. One cue per utterance, source time. Cancel stops, saves nothing. |
| Card > Pin here | Pins the current time to the passage crossing 40% of the view. |
| Passage pin time chip | Plays from that moment. Playback lights the passage reached and keeps it in view. |
| Card > Pin sections (n) | Lecture `## mm:ss` sections found beside the file become pins. |
| Media > Timeline on a YouTube embed | Card plays the video in a `youtube-nocookie.com` embed; cue click, pins, Space, arrows seek it. |
| YouTube card > Transcribe | Captions via `yt-dlp` (note language, then English). No captions: audio -> speech engine. |

- Cues already on disk win, no engine run: `<base>.vtt` / `<base>.<lang>.vtt` / `.srt` beside the file, else `<base>.md` lecture note.
- Attached files are served only by a token the pick registered (`omarkie-asset://media/<token>`, app data `attached-media.json`, newest 500).
- Transcribe needs `ffmpeg` on `PATH`; cap 4 h, 2000 cues.
- Undo: attach, transcript, every pin = Glass undo.
- Card and Fold lecture bar share one player clock (`src/voice/use-media-clock.ts`).
- YouTube needs Preferences > Show remote images. Off: card says so, no embed, no transcript fetch, zero requests.
- Learning mode still blocks the note's own embed (placeholder). Timeline binds the placeholder; only the card loads the player.
- YouTube transcript needs `yt-dlp` on `PATH`; scratch files go to the temp folder and are removed after.

## Lecture note

- `Lecture YYYY-MM-DD HHMM.md` beside the source note; `(2)` on a clash.
- Audio: `<title>.m4a` (MP4/Opus) beside it, embedded as `![[<title>.m4a]]`. No MP4 recorder: note only, no audio.
- Camera / screen: `<title>.webm` (VP8/Opus, 15 fps screen), embedded as `![[<title>.webm]]`. Cap 2 GB.
- Recording streams to app data `lecture-streams/<id>.part` one second at a time, never held whole in memory; Save moves it beside the note, Cancel/Escape deletes it.
- Screen: the system picker (Wayland portal) chooses the screen or window.
- Sections `## mm:ss`: at 0:00, at each Mark, every 5 min.
- Paragraphs: `mm:ss.t text`, time = first word in the audio (0.1 s, floored). New paragraph after a 1.5 s pause or 45 s.
- Times are on the `.m4a` clock: the first 20 s of recorder and transcriber audio are matched at Save, so a seek lands on the word.
- Fold Topic lines and cards play the audio from that second (see `document-workflows.md`).

## AXI

```
omarkie-axi voice transcribe --wav take.wav [--mode dictation|memo|lecture|ask] [--language es]
omarkie-axi memo list --note note.md [--full]
```

## Failure rules

- Hook fails: audio is kept under `voice-failed/` (newest 20) and the UI says why.
- Empty transcript: no sticky, no memo; notice `No speech was heard.`
- Lecture with no transcript: nothing is written.
