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

#include "AddressableLatchElm.h"

#include <algorithm>
#include <cmath>

void AddressableLatchElm::setupPins() {
    if (!bits)
        return;
    int n = bits, outs = outputCount();
    sizeX = 3;
    sizeY = std::max(n + 3, outs);
    pins.assign(getPostCount(), Pin());
    for (int i = 0; i < n; i++)
        pins[addrPost(i)] = Pin(this, i, SIDE_W, "A" + std::to_string(i));
    pins[dPost()] = Pin(this, n, SIDE_W, "D");
    pins[gPost()] = Pin(this, n + 1, SIDE_W, "/G");
    pins[gPost()].fixName();
    pins[clrPost()] = Pin(this, n + 2, SIDE_W, "/CLR");
    pins[clrPost()].fixName();
    for (int i = 0; i < outs; i++) {
        Pin &p = pins[qPost(i)] = Pin(this, i, SIDE_E, "Q" + std::to_string(i));
        p.output = true;
        p.state = true;
    }
    allocNodes();
}

void AddressableLatchElm::execute() {
    int addr = 0;
    for (int i = 0; i < bits; i++)
        if (pins[addrPost(i)].value)
            addr |= 1 << i;
    bool d = pins[dPost()].value;
    bool enabled = !pins[gPost()].value;
    bool clear = !pins[clrPost()].value;
    for (int i = 0; i < outputCount(); i++) {
        Pin &p = pins[qPost(i)];
        if (enabled && i == addr)
            p.value = d;
        else if (clear)
            p.value = false;
    }
}

std::optional<EditInfo> AddressableLatchElm::getChipEditInfo(int n) {
    if (n == 0)
        return EditInfo("# of Address Bits", bits, 1, 1).setDimensionless().setStructural();
    return std::nullopt;
}

void AddressableLatchElm::setChipEditValue(int n, EditInfo &ei) {
    if (n == 0) {
        if (ei.value >= 1 && ei.value <= 6) {
            bits = (int) std::trunc(ei.value);
            setupPins();
            setPoints();
        } else
            ei.setError("must be 1-6");
    }
}
