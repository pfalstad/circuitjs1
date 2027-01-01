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

#include <cmath>
#include <memory>
#include <vector>

#include "core/LiveAudio.h"

// plays live audio with miniaudio (the LiveAudio class in the TS version); see LiveAudioStream
class LiveAudioPlayer : public LiveAudio {
public:
    LiveAudioPlayer(int rate, double volume);
    // fades out, then stops
    ~LiveAudioPlayer() override;

    // false if the audio device can't be opened
    bool start();
    void push(double v) override;
    void setVolume(double volume) override;

    struct Impl;

private:
    std::unique_ptr<Impl> impl;
    int rate;
    std::vector<float> chunk;
    size_t chunkLen = 0;
    // for removing DC and setting the volume
    double lastIn = NAN;
    double lastOut = 0;
    double peak = 0;
};
