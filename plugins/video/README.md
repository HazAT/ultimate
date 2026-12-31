# Video

Agents watch video files: a clip you attach in a chat, a screen recording a tester made, any MP4, WebM, MOV or MKV on the machine they work on. They get its frames as pictures, each with the second it shows,
and what is said in it as text with seconds, in their own context.

## For people

- **Attach a clip** to a message, or name a file's path, and ask about it: "what goes wrong at the end?", "when does the menu open?". The agent looks at an overview first, then closer at what matters.
- **Sound** is written down on this Pi's machine by voice mode's speech model (Parakeet, 25 European languages, German and English among them). Where voice mode isn't installed, or its models weren't downloaded,
  the agent is told that the sound wasn't written down, and says so. Music and noises aren't written down at all: the agent knows only that the file has sound.
- **What leaves the machine:** the frames the agent asks for go to its model's provider, as screenshots do. The file and its sound don't.
- **Switch it off** for a place in its Settings, under Agent tools, "Video".

## What the agent gets

`video_view({ path, start?, end?, fps?, resolution?, crop?, modalities? })`, a tool every agent has, helpers too:

- the file's length, size, frame rate and its sound's codec, or that it has none;
- the window's frames, at most 40 a call, each after a line with its second; a frame that looks the same as the one before is left out, so one frame may stand for several seconds (the line says until when).
  Left out, `fps` gives about ten frames over the window; `next` says where to go on when there were more;
- what is said in the window, a line for each stretch of speech with its seconds (±0.3 s), at most 20 minutes a call.

Its description teaches the way Codex's video understanding works: an overview of 8 to 12 frames, then short windows at 10 to 30 fps around what matters, one sharp frame or a `crop` for small text.

## How it works

- **Frames:** ffmpeg on the machine the conversation works on, through Pi Roam's environment of the call, so a session on another machine works as one on this one; that machine needs `ffmpeg` and `ffprobe`. The first frame
  of each `1 / fps` s by its own time (`select`: `fps` would move it onto the tick), then `crop`, then `mpdecimate` (a little stricter than its defaults), then the scale; `showinfo` gives each frame's time.
- **Recordings without a length:** a browser's recording (MediaRecorder, a screencast) is a WebM written as a stream, whose header has no length and no frame rate. ffprobe then reads its packets' times, nothing decoded
  and no copy written: the last packet's end is the length, the picture's packets over it the frame rate. A remux would read the whole file just as well, and write it once more.
- **Sound:** ffmpeg makes 16 kHz mono PCM and finds the stretches of speech by its silences. Each stretch goes to a copy of pi-speech of the worker's own, started from voice mode's files in the Pi's cache folder
  (`badlogic.voice/bin`, `badlogic.voice/models`) for one call and ended after it, as voice mode's own server keeps its token to itself. pi-speech's `/listen` gives texts but no times, hence the stretches. It holds about 1.2 GB
  of memory for those seconds.
- **No upload, no key, no patch to Pi Roam:** the frames are pictures of the tool's own result, which Pi Roam sends to every provider that takes pictures (to Codex as `input_image`). The model never hears the sound itself:
  Pi Roam's messages carry text and pictures alone.

## Recordings from Hex

Hex's one file for agents (`plugins/recordings`) leaves out the film and the sound: it has pictures and your words already, with their times and marks. Hex's full capture keeps `recording.mp4` and `audio.wav` beside them, and its
own screen recordings are MP4 files with their sound: those go through `video_view` like any clip. For the one file to carry the film, Hex would have to put `recording.mp4` into it (with `videoOffsetMs`, which its manifest
has already); the recordings plugin would then keep it as a file and name it in what the agent gets.

## Limits

- What happens between two frames is missed: a one-frame glitch needs a short window at a high rate.
- A stretch of speech without a pause, as under music, gets one line with its whole span.
- A file over 20 minutes is written down in parts, one call each.
