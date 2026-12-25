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

#include "ChipElm.h"

// Digital (magnitude) comparator (7485 at 4 bits): compares unsigned A and B and drives A<B, A=B
// or A>B.  When A equals B, the cascade inputs (from the next less significant stage) decide, as
// on the 74LS85:
//
//   IA>B IA<B IA=B   A>B A<B A=B
//    X    X    H      L   L   H
//    H    L    L      H   L   L
//    L    H    L      L   H   L
//    H    H    L      L   L   L
//    L    L    L      H   H   L
//
// so the outputs are A=B = IA=B, A>B = !IA=B & !IA<B, A<B = !IA=B & !IA>B.  The cascade inputs
// are optional (off by default); without them it acts as if IA=B were high.
class DigitalComparatorElm : public ChipElm {
public:
    ELM_CLASS(DigitalComparatorElm)
    CHIP_CONSTRUCTORS(DigitalComparatorElm, ChipElm)
    static constexpr int FLAG_CASCADE = 1 << 1;
    bool hasCascade() { return hasFlag(FLAG_CASCADE); }

    // post layout: A0..A(n-1), B0..B(n-1), outputs A<B, A=B, A>B, then (optional) cascade
    // inputs IA<B, IA=B, IA>B
    int aPost(int i) { return i; }
    int bPost(int i) { return bits + i; }
    int outPost() { return 2 * bits; }
    int cascadePost() { return 2 * bits + 3; }

    bool needsBits() override { return true; }
    int defaultBitCount() override { return 4; }
    bool allowBus() override { return true; }
    std::string getChipName() override { return "Digital Comparator (7485)"; }
    void setupPins() override;
    int getPostCount() override { return bits ? 2 * bits + 3 + (hasCascade() ? 3 : 0) : 0; }
    int getVoltageSourceCount() override { return 3; }
    void execute() override;
    std::optional<EditInfo> getChipEditInfo(int n) override;
    void setChipEditValue(int n, EditInfo &ei) override;
    std::string getXmlDumpType() override { return "dcmp"; }
};
