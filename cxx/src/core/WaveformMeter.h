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
#include <limits>

// Measures a periodic waveform one sample at a time (used by the voltmeter, test point and ammeter).
//
// A period runs from one rising crossing of the midpoint to the next, where the midpoint is halfway
// between the max and min of the previous period.  The crossing has to clear the midpoint by a
// hysteresis band (a fraction of peak-to-peak) to count, so ripple, ringing, noise or extra local
// peaks within a cycle don't start a new period.  Max, min, RMS and average are taken over whole
// periods.  If the signal isn't periodic (DC, or it stops crossing the midpoint), the results
// describe a window of recent samples instead, and period, pulse width, duty cycle and frequency are 0.
class WaveformMeter {
public:
    static constexpr double HYSTERESIS = 0.1;  // fraction of peak-to-peak a crossing must clear
    static constexpr double MIN_TIMEOUT = 16;  // samples

    // results
    double max = 0;
    double min = 0;
    double rms = 0;
    double avg = 0;
    double period = 0;
    double pulseWidth = 0;
    double dutyCycle = 0;
    double frequency = 0;

    void reset() {
        max = min = rms = avg = 0;
        period = pulseWidth = dutyCycle = frequency = 0;
        started = false;
        periodStart = fallTime = -1;
        timeout = MIN_TIMEOUT;
    }

    void step(double v, double t) {
        if (!started) {
            started = true;
            refMax = refMin = v;
            prevV = v;
            prevT = t;
            high = aboveMid = false;
            periodStart = fallTime = -1;
            sinceCrossing = 0;
            startWindow();
        }
        if (v > refMax) refMax = v;
        if (v < refMin) refMin = v;
        double mid = (refMax + refMin) / 2;
        double h = (refMax - refMin) * HYSTERESIS;

        // note when the signal crosses the midpoint, interpolating between samples
        bool above = v > mid;
        if (above != aboveMid) {
            double dv = v - prevV;
            double tc = (dv != 0) ? prevT + (t - prevT) * (mid - prevV) / dv : t;
            tc = std::min(std::max(tc, prevT), t);
            if (above)
                midUpTime = tc;
            else
                midDownTime = tc;
            aboveMid = above;
        }
        prevV = v;
        prevT = t;

        sinceCrossing++;
        if (h > 0) {
            if (high && v < mid - h) {
                high = false;
                fallTime = midDownTime;
                sinceCrossing = 0;
            } else if (!high && v > mid + h) {
                high = true;
                sinceCrossing = 0;
                risingCrossing(midUpTime);
            }
        }
        if (sinceCrossing > timeout)
            rebaseline(v);

        count++;
        sum += v;
        sumSq += v * v;
        if (v > winMax) winMax = v;
        if (v < winMin) winMin = v;

        // until we have a full period, show stats for the samples so far
        if (period == 0)
            publishWindow();
    }

private:
    bool started = false;
    // range used to set the midpoint and hysteresis band: the extremes of the last period,
    // widened by any sample outside them
    double refMax = 0;
    double refMin = 0;
    bool high = false;          // past the upper hysteresis threshold (and not yet below the lower one)
    bool aboveMid = false;
    double prevV = 0;
    double prevT = 0;
    double midUpTime = 0;       // when the signal last went up through the midpoint
    double midDownTime = 0;
    double periodStart = -1;    // time the current period started, or -1 if not in one
    double fallTime = -1;       // time of the falling crossing in the current period
    // stats over the current window (since the last rising crossing or rebaseline)
    double winMax = 0;
    double winMin = 0;
    double sum = 0;
    double sumSq = 0;
    double count = 0;
    double sinceCrossing = 0;   // samples since the signal last crossed the hysteresis band
    double timeout = MIN_TIMEOUT;

    void startWindow() {
        winMax = -std::numeric_limits<double>::infinity();
        winMin = std::numeric_limits<double>::infinity();
        sum = sumSq = count = 0;
    }

    void publishWindow() {
        if (count == 0)
            return;
        max = winMax;
        min = winMin;
        rms = std::sqrt(sumSq / count);
        avg = sum / count;
    }

    void risingCrossing(double tc) {
        if (periodStart >= 0 && tc > periodStart && count > 0) {
            // completed a full period
            period = tc - periodStart;
            frequency = 1 / period;
            pulseWidth = (fallTime > periodStart) ? fallTime - periodStart : 0;
            dutyCycle = pulseWidth / period;
            publishWindow();
            refMax = winMax;
            refMin = winMin;
            // if no crossings happen for a few periods, the signal has changed
            timeout = std::max(MIN_TIMEOUT, 3 * count);
        }
        periodStart = tc;
        startWindow();
    }

    // the signal hasn't crossed the hysteresis band in a while: it's DC, too slow to have
    // shown a full period yet, or it changed so it no longer crosses the old band.  Reset the
    // reference range to what we've seen recently, and wait longer next time in case it's slow.
    void rebaseline(double v) {
        if (count > 0) {
            refMax = std::max(winMax, v);
            refMin = std::min(winMin, v);
        }
        double mid = (refMax + refMin) / 2;
        high = aboveMid = v > mid;
        periodStart = fallTime = -1;
        timeout = (period > 0) ? std::max(MIN_TIMEOUT, timeout / 3) : timeout * 2;
        period = frequency = pulseWidth = dutyCycle = 0;
        sinceCrossing = 0;
        startWindow();
    }
};
