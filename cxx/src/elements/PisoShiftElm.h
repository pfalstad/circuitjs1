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

// contributed by Edward Calver
class PisoShiftElm : public ChipElm {
public:
    bool showPropertiesOnCreate() override { return false; }
    ELM_CLASS(PisoShiftElm)
    static constexpr int FLAG_NEW_BEHAVIOR = 2;
    // Options below need FLAG_NEW_BEHAVIOR.  Their pins go after the D inputs, so the
    // existing post numbers (LD, CLK, Q, SER, D*) never move.
    static constexpr int FLAG_SYNC_LOAD = 4;     // /LD sampled on the clock edge (74166, 74195)
    static constexpr int FLAG_PAR_OUT = 8;       // parallel outputs Q0..Q(n-1)
    static constexpr int FLAG_INV_OUT = 16;      // inverted serial output /Q(n-1)
    static constexpr int FLAG_CLEAR = 32;        // async active-low /CLR
    static constexpr int FLAG_CLK_INHIBIT = 64;  // INH high blocks the clock (74166)
    std::vector<bool> data;
    int dataIndex = 0;
    bool clockState = false;
    bool loadState = false;
    int dataPinIndex = 0;

    CHIP_CONSTRUCTORS(PisoShiftElm, ChipElm)
    void postConstruct(StringTokenizer *st) override;
    void dumpXmlState(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;
    int getDumpType() override { return 186; }
    std::string getChipName() override { return "PISO shift register"; }
    bool needsBits() override { return true; }
    int defaultBitCount() override { return 8; }
    bool hasNewBhvr() { return (flags & FLAG_NEW_BEHAVIOR) != 0; }
    bool opt(int f) { return hasNewBhvr() && (flags & f) != 0; }
    bool syncLoad() { return opt(FLAG_SYNC_LOAD); }
    bool hasParOut() { return opt(FLAG_PAR_OUT); }
    bool hasInvOut() { return opt(FLAG_INV_OUT); }
    bool hasClear() { return opt(FLAG_CLEAR); }
    bool hasClkInhibit() { return opt(FLAG_CLK_INHIBIT); }

    // post indices of the optional pins (-1 if absent)
    int parOutPinIndex = -1;
    int invOutPinIndex = -1;
    int clearPinIndex = -1;
    int inhibitPinIndex = -1;

    void reset() override;
    void setupPins() override;
    // value of stage k (k=0 next to SER, k=bits-1 drives Q) in the circular buffer
    bool stage(int k);
    void writeOutputs();
    int getPostCount() override {
        return (hasNewBhvr() ? 4 : 3) + bits + (hasParOut() ? bits - 1 : 0) + (hasInvOut() ? 1 : 0) +
               (hasClkInhibit() ? 1 : 0) + (hasClear() ? 1 : 0);
    }
    int getVoltageSourceCount() override { return 1 + (hasParOut() ? bits - 1 : 0) + (hasInvOut() ? 1 : 0); }
    void loadClock() override {
        clockState = pins[1].value || (inhibitPinIndex >= 0 && pins[inhibitPinIndex].value);
        loadState = pins[0].value;
    }
    void execute() override;

private:
    void load();
    void shift();
    // behavior with any of the optional pins/modes enabled (new behavior only)
    void executeExtended();

public:
    std::optional<EditInfo> getChipEditInfo(int n) override;
    void setChipEditValue(int n, EditInfo &ei) override;
};
