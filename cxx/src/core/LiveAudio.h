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

// Plays an audio output's samples as the simulation makes them (see AudioOutputElm).  The app's
// version is LiveAudioPlayer, started with SimApp::startLiveAudio(); deleting it stops it.
class LiveAudio {
public:
    virtual ~LiveAudio() = default;
    // play the next sample, a voltage
    virtual void push(double v) = 0;
    virtual void setVolume(double volume) = 0;
};
