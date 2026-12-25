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

// Bidirectional universal shift register (74194 at 4 bits).  On each rising clock edge,
//
//   S1 S0
//    L  L   hold
//    L  H   shift right: Q0 <- SR, Qk <- Q(k-1)   (toward Q(n-1); QA->QD on the 74194)
//    H  L   shift left:  Q(n-1) <- SL, Qk <- Q(k+1)
//    H  H   parallel load: Qk <- Dk
//
// /CLR is asynchronous and active low.  The register state is the output pins' own values,
// which ChipElm saves and restores.
class UniversalShiftElm : public ChipElm {
public:
    ELM_CLASS(UniversalShiftElm)
    CHIP_CONSTRUCTORS(UniversalShiftElm, ChipElm)

    // post layout: D0..D(n-1), Q0..Q(n-1), SR, SL, S0, S1, CLK, /CLR
    int dPost(int k) { return k; }
    int qPost(int k) { return bits + k; }
    int srPost() { return 2 * bits; }
    int slPost() { return 2 * bits + 1; }
    int s0Post() { return 2 * bits + 2; }
    int s1Post() { return 2 * bits + 3; }
    int clkPost() { return 2 * bits + 4; }
    int clrPost() { return 2 * bits + 5; }

    bool needsBits() override { return true; }
    int defaultBitCount() override { return 4; }
    std::string getChipName() override { return "Universal Shift Register (74194)"; }
    void setupPins() override;
    int getPostCount() override { return bits ? 2 * bits + 6 : 0; }
    int getVoltageSourceCount() override { return bits; }
    void loadClock() override { lastClock = pins[clkPost()].value; }
    void execute() override;
    std::optional<EditInfo> getChipEditInfo(int n) override;
    void setChipEditValue(int n, EditInfo &ei) override;
    std::string getXmlDumpType() override { return "ushift"; }
};
