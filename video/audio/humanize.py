"""Make the LilyPond MIDI (dynamics stripped) play like a soft piano reading:
pp-p velocities shaped by phrase and register, sustain pedal changed every half bar,
and small timing jitter. Input/output: MIDI paths."""
import sys, random, math, mido
random.seed(7)
src, dst = sys.argv[1], sys.argv[2]
m = mido.MidiFile(src)
tpb = m.ticks_per_beat; bar = int(tpb * 4.5)  # 9/8 at quarter = 60 -> one bar = 4.5 quarters
out = mido.MidiFile(type=1, ticks_per_beat=tpb)
out.tracks.append(m.tracks[0])
for ti, tr in enumerate(m.tracks[1:]):
    absmsgs = []; t = 0
    for msg in tr:
        t += msg.time
        if msg.type in ('note_on', 'note_off'):
            if msg.type == 'note_on' and msg.velocity > 0:
                b = t / bar
                phrase = 0.5 - 0.5 * math.cos(2 * math.pi * (b % 4) / 4)       # 4-bar swell
                reg = (msg.note - 60) / 30
                base = 44 if ti == 0 else 34
                v = base + 14 * phrase + 8 * reg + random.uniform(-4, 4)
                if b > 26 and b < 50: v += 10                                 # un poco mosso section, fuller
                msg = msg.copy(velocity=int(max(18, min(92, v))), channel=0)
                jit = random.randint(0, int(tpb * 0.02))
            else:
                msg = msg.copy(channel=0); jit = 0
            absmsgs.append((t + jit, msg))
        elif not msg.is_meta or msg.type == 'track_name':
            absmsgs.append((t, msg))
    if ti == 0:  # pedal on the upper track: lift and re-press every half bar
        end = max(a for a, _ in absmsgs)
        for s in range(0, end + bar, bar // 2):
            absmsgs.append((s, mido.Message('control_change', control=64, value=0, channel=0)))
            absmsgs.append((s + 20, mido.Message('control_change', control=64, value=100, channel=0)))
    absmsgs.sort(key=lambda x: x[0])
    nt = mido.MidiTrack(); prev = 0
    nt.append(mido.Message('program_change', program=0, channel=0))
    for a, msg in absmsgs:
        nt.append(msg.copy(time=a - prev)); prev = a
    out.tracks.append(nt)
out.save(dst)
