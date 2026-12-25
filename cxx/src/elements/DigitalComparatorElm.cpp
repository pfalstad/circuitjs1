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

#include "DigitalComparatorElm.h"

#include <algorithm>
#include <cmath>

void DigitalComparatorElm::setupPins() {
    if (!bits)
        return;
    int n = bits;
    int rows = useBus() ? 1 : n;
    bool cascade = hasCascade();
    // with cascade inputs, they go under A and B with the outputs beside them; without, the
    // outputs sit beside A and B, centered
    sizeX = cascade ? 3 : 2;
    sizeY = cascade ? 2 * rows + 3 : std::max(2 * rows, 3);
    int outRow = cascade ? 2 * rows : (sizeY - 3) / 2;
    pins.assign(getPostCount(), Pin());
    makeBitPins(n, 0, SIDE_W, aPost(0), "A", false, false, false);
    makeBitPins(n, rows, SIDE_W, bPost(0), "B", false, false, false);
    static const char *outNames[] = {"A<B", "A=B", "A>B"};
    for (int k = 0; k < 3; k++) {
        pins[outPost() + k] = Pin(this, outRow + k, SIDE_E, outNames[k]);
        pins[outPost() + k].output = true;
    }
    if (cascade) {
        static const char *inNames[] = {"IA<B", "IA=B", "IA>B"};
        for (int k = 0; k < 3; k++)
            pins[cascadePost() + k] = Pin(this, 2 * rows + k, SIDE_W, inNames[k]);
    }
    allocNodes();
}

void DigitalComparatorElm::execute() {
    int cmp = 0;
    for (int i = bits - 1; i >= 0 && cmp == 0; i--) {
        bool a = pins[aPost(i)].value, b = pins[bPost(i)].value;
        if (a != b)
            cmp = a ? 1 : -1;
    }
    bool lt = cmp < 0, eq = false, gt = cmp > 0;
    if (cmp == 0) {
        bool c = hasCascade();
        bool iLt = c && pins[cascadePost()].value;
        bool iEq = !c || pins[cascadePost() + 1].value;
        bool iGt = c && pins[cascadePost() + 2].value;
        eq = iEq;
        gt = !iEq && !iLt;
        lt = !iEq && !iGt;
    }
    pins[outPost()].value = lt;
    pins[outPost() + 1].value = eq;
    pins[outPost() + 2].value = gt;
}

std::optional<EditInfo> DigitalComparatorElm::getChipEditInfo(int n) {
    if (n == 0)
        return EditInfo("# of Bits", bits, 1, 1).setDimensionless().setStructural();
    if (n == 1)
        return EditInfo::createCheckbox("Cascade Inputs", hasCascade()).setStructural();
    return std::nullopt;
}

void DigitalComparatorElm::setChipEditValue(int n, EditInfo &ei) {
    if (n == 0) {
        if (ei.value >= 1 && ei.value <= 32) {
            bits = (int) std::trunc(ei.value);
            setupPins();
            setPoints();
        } else
            ei.setError("must be 1-32");
    }
    if (n == 1) {
        flags = ei.changeFlag(flags, FLAG_CASCADE);
        setupPins();
        setPoints();
    }
}
