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

// Addressable latch (74LS259 at 3 address bits): 2^n level-sensitive latches sharing one data
// input D, with the address A0..A(n-1) picking which one /G writes.
//
//   /CLR /G
//    H   L   addressable latch: the addressed Q follows D, the others hold
//    H   H   memory: every Q holds
//    L   L   demultiplexer: the addressed Q follows D, the others are 0
//    L   H   clear: every Q is 0
//
// The latch state is the output pins' own values, which ChipElm saves and restores.
class AddressableLatchElm : public ChipElm {
public:
    ELM_CLASS(AddressableLatchElm)
    CHIP_CONSTRUCTORS(AddressableLatchElm, ChipElm)

    // post layout: A0..A(n-1), D, /G, /CLR, then Q0..Q(2^n-1)
    int addrPost(int i) { return i; }
    int dPost() { return bits; }
    int gPost() { return bits + 1; }
    int clrPost() { return bits + 2; }
    int qPost(int i) { return bits + 3 + i; }
    int outputCount() { return 1 << bits; }

    bool needsBits() override { return true; }
    int defaultBitCount() override { return 3; }
    std::string getChipName() override { return "Addressable Latch (74259)"; }
    void setupPins() override;
    int getPostCount() override { return bits ? bits + 3 + outputCount() : 0; }
    int getVoltageSourceCount() override { return outputCount(); }
    void execute() override;
    std::optional<EditInfo> getChipEditInfo(int n) override;
    void setChipEditValue(int n, EditInfo &ei) override;
    std::string getXmlDumpType() override { return "alatch"; }
};
