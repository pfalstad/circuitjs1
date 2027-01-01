/*
    Copyright (C) Paul Falstad and Iain Sharp

    This file is part of CircuitJS1.

    CircuitJS1 is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 2 of the License, or
    (at your option) any later version.

    CircuitJS1 is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with CircuitJS1.  If not, see <http://www.gnu.org/licenses/>.
*/

#pragma once

#include <algorithm>
#include <cmath>
#include <vector>

// Buffers live audio (the audio worklet in the TS version's LiveAudio.ts).  The simulation runs in
// bursts, one per frame, so this buffers about TARGET seconds of samples.  It plays them at the speed
// they are arriving: normally real time (while audio is live, SimulationManager::runCircuit() runs
// the simulation at that speed), but if the simulation can't keep up, playback slows down with it,
// lowering the pitch, instead of breaking up.
//
// The audio device is opened at the samples' own rate, so miniaudio converts them to the hardware's.
// Normally we pass the samples on unchanged.  We only interpolate between them while changing the speed.
class LiveAudioStream {
public:
    static constexpr double TARGET = .12;  // seconds of samples to keep buffered

    // rate is the samples' rate, and sampleRate is the rate that process() is called for
    LiveAudioStream(double rate, double sampleRate) : rate(rate), sampleRate(sampleRate), buf((size_t) (rate * 2)) {}

    void add(const float *samples, size_t n) {
        for (size_t i = 0; i != n; i++)
            buf[(size_t) (written++ % (long long) buf.size())] = samples[i];
        arrived += (double) n;
    }

    // fade out, then end
    void finish() { done = true; }

    // make the next n samples.  Returns false once it has ended
    bool process(float *out, size_t n) {
        double dt = n / sampleRate;
        idle += dt;
        if (arrived != 0) {
            if (idle < .25) {  // otherwise it was paused, so keep the old speed
                double now = arrived / rate / idle;
                speed += (now - speed) * (1 - std::exp(-idle / 2));
                recent += (now - recent) * (1 - std::exp(-idle / .4));
                if (std::abs(recent - speed) > .15)
                    speed = recent;
            }
            arrived = idle = 0;
        }

        double ahead = (written - pos) / rate;
        if (ahead > TARGET * 4) {  // too far behind: skip
            pos = written - std::floor(TARGET * rate);
            ahead = TARGET;
        }
        if (!playing && ahead >= TARGET) {
            // skip any excess, rather than playing fast to work it off
            pos = written - std::floor(TARGET * rate);
            playing = true;
            fill = TARGET;
        }
        fill += (ahead - fill) * dt / .2;
        // how far the buffer is from its target, -1 to 1
        double error = std::max(-1., std::min(1., (fill - TARGET) / TARGET));
        // (the simulation never runs faster than real time, though samples can arrive in a lump)
        double step = (speed > .97 ? 1 : speed) * rate / sampleRate;
        bool exact = step == 1;  // can we play the samples unchanged?
        correcting = !exact || std::abs(error) > (correcting ? .05 : .3);
        if (correcting)
            step *= 1 + error * .05;
        else if (pos != std::floor(pos))
            step = 1.001;  // until we're back on a sample
        double fade = 1 / (.005 * sampleRate);
        for (size_t i = 0; i != n; i++) {
            long long k = (long long) std::floor(pos);
            if (playing && k + 2 >= written) {  // ran out
                playing = false;
                speed = recent;
            }
            if (playing) {
                // cubic interpolation
                double f = pos - k;
                double a = at(k - 1), b = at(k), c = at(k + 1), d = at(k + 2);
                last = b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
                pos += step;
                if (!correcting && step != 1 && (long long) std::floor(pos) != k + 1) {
                    pos = std::floor(pos);
                    step = 1;
                }
            }
            gain = playing && !done ? std::min(1., gain + fade) : std::max(0., gain - fade);
            out[i] = (float) (last * gain);
        }
        return !(done && gain == 0);
    }

private:
    double rate, sampleRate;
    std::vector<float> buf;  // ring buffer
    long long written = 0;   // samples ever written
    double pos = 0;          // samples ever played (fractional)
    double arrived = 0;      // samples since the last block
    // seconds since any arrived.  (the first to arrive may have been piling up while the
    // audio device started, so they say nothing about the speed)
    double idle = INFINITY;
    double speed = 1;   // simulated seconds arriving per second...
    double recent = 1;  // ...and a quicker but less steady estimate
    double fill = TARGET;     // smoothed seconds buffered
    bool playing = false;
    bool correcting = false;  // changing the speed to get the buffer back to TARGET
    double gain = 0;          // for fading in and out
    double last = 0;
    bool done = false;

    double at(long long i) const { return i < 0 ? 0 : buf[(size_t) (i % (long long) buf.size())]; }
};
