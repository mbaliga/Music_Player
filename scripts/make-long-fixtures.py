#!/usr/bin/env python3
"""Generate the long-track fixtures for scripts/verify-long-tracks.py (not committed: they are big and ffmpeg makes them in seconds).

Each file is a sequence of 17 s segments; segment k is a pure tone of 300 + 8 k Hz (k = 0 .. 317 covers 90 minutes), so the dominant frequency of the
output says exactly which second of the file is playing. Usage: python3 scripts/make-long-fixtures.py [outdir]  (default /tmp/rt-long)
Fixtures: long90.flac (90 min stereo 44.1k), long60.mp3 (60 min CBR 96k), long40v.mp3 (40 min VBR), long25.wav (25 min mono 22.05k 16-bit)."""
import os, subprocess, sys
import numpy as np

SEG = 17
def tone_seconds(k0, k1, rate, ch):
    """PCM s16le bytes for segments k0..k1-1"""
    for k in range(k0, k1):
        t = (np.arange(SEG * rate) + k * SEG * rate) / rate
        f = 300 + 8 * k
        x = (np.sin(2 * np.pi * f * (t - k * SEG)) * 0.4 * 32767).astype('<i2')
        yield (np.repeat(x[:, None], ch, axis=1) if ch > 1 else x).tobytes()

def make(path, minutes, rate, ch, codec_args):
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(rate), '-ac', str(ch), '-i', 'pipe:0', *codec_args, path], stdin=subprocess.PIPE)
    for chunk in tone_seconds(0, (minutes * 60) // SEG + 1, rate, ch): p.stdin.write(chunk)
    p.stdin.close(); p.wait(); assert p.returncode == 0, path

def main(out='/tmp/rt-long'):
    os.makedirs(out, exist_ok=True)
    spec = [('long90.flac', 90, 44100, 2, ['-c:a', 'flac']),
            ('long60.mp3', 60, 44100, 2, ['-c:a', 'libmp3lame', '-b:a', '96k', '-write_xing', '0', '-id3v2_version', '0']),
            ('long40v.mp3', 40, 44100, 2, ['-c:a', 'libmp3lame', '-q:a', '5']),
            ('long25.wav', 25, 22050, 1, ['-c:a', 'pcm_s16le'])]
    for name, minutes, rate, ch, args in spec:
        p = os.path.join(out, name)
        if not os.path.exists(p): make(p, minutes, rate, ch, args)
        print(name, round(os.path.getsize(p) / 1e6, 1), 'MB', flush=True)
    return out
if __name__ == '__main__': main(*sys.argv[1:2])
