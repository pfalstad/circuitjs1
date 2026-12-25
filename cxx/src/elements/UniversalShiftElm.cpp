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

#include "UniversalShiftElm.h"

#include <cmath>

void UniversalShiftElm::setupPins() {
    if (!bits)
        return;
    int n = bits;
    // D on top and Q on the bottom, Q0 on the left: shifting right moves data left to right,
    // with SR coming in on the left and SL on the right
    sizeX = n + 2;
    sizeY = 5;
    pins.assign(getPostCount(), Pin());
    for (int k = 0; k < n; k++) {
        pins[dPost(k)] = Pin(this, k + 1, SIDE_N, "D" + std::to_string(k));
        Pin &q = pins[qPost(k)] = Pin(this, k + 1, SIDE_S, "Q" + std::to_string(k));
        q.output = true;
        q.state = true;
    }
    pins[srPost()] = Pin(this, 0, SIDE_W, "SR");
    pins[s0Post()] = Pin(this, 1, SIDE_W, "S0");
    pins[s1Post()] = Pin(this, 2, SIDE_W, "S1");
    pins[clkPost()] = Pin(this, 3, SIDE_W, "");
    pins[clkPost()].clock = true;
    pins[clrPost()] = Pin(this, 4, SIDE_W, "/CLR");
    pins[clrPost()].fixName();
    pins[slPost()] = Pin(this, 0, SIDE_E, "SL");
    allocNodes();
}

void UniversalShiftElm::execute() {
    int n = bits;
    bool clk = pins[clkPost()].value;
    bool rising = clk && !lastClock;
    lastClock = clk;
    if (!pins[clrPost()].value) {
        for (int k = 0; k < n; k++)
            pins[qPost(k)].value = false;
        return;
    }
    if (!rising)
        return;
    std::vector<bool> q(n);
    for (int k = 0; k < n; k++)
        q[k] = pins[qPost(k)].value;
    bool s0 = pins[s0Post()].value, s1 = pins[s1Post()].value;
    for (int k = 0; k < n; k++) {
        bool v = q[k];
        if (s0 && s1)
            v = pins[dPost(k)].value;
        else if (s0)
            v = k == 0 ? pins[srPost()].value : q[k - 1];
        else if (s1)
            v = k == n - 1 ? pins[slPost()].value : q[k + 1];
        pins[qPost(k)].value = v;
    }
}

std::optional<EditInfo> UniversalShiftElm::getChipEditInfo(int n) {
    if (n == 0)
        return EditInfo("# of Bits", bits, 1, 1).setDimensionless().setStructural();
    return std::nullopt;
}

void UniversalShiftElm::setChipEditValue(int n, EditInfo &ei) {
    if (n == 0) {
        if (ei.value >= 1) {
            bits = (int) std::trunc(ei.value);
            setupPins();
            setPoints();
        } else
            ei.setError("must be >= 1");
    }
}
