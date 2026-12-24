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

class DFlipFlopElm : public ChipElm {
public:
    bool showPropertiesOnCreate() override { return false; }
    ELM_CLASS(DFlipFlopElm)
    static constexpr int FLAG_RESET = 2;
    static constexpr int FLAG_SET = 4;
    static constexpr int FLAG_INVERT_SET_RESET = 8;
    bool hasReset() { return (flags & FLAG_RESET) != 0 || hasSet(); }
    bool hasSet() { return (flags & FLAG_SET) != 0; }
    bool invertSetReset() { return (flags & FLAG_INVERT_SET_RESET) != 0; }

    CHIP_CONSTRUCTORS(DFlipFlopElm, ChipElm)
    void postConstruct(StringTokenizer *st) override;
    // Q-bar isn't saved, so set it from Q, as the constructor does for the text format
    void undumpXml(CircuitXMLDeserializer &xml) override {
        ChipElm::undumpXml(xml);
        pins[2].value = !pins[1].value;
    }
    std::string getChipName() override { return "D flip-flop"; }
    void setupPins() override;
    int getPostCount() override { return 4 + (hasReset() ? 1 : 0) + (hasSet() ? 1 : 0); }
    int getVoltageSourceCount() override { return 2; }
    void loadClock() override { lastClock = pins[3].value; }
    void execute() override;
    int getDumpType() override { return 155; }
    std::optional<EditInfo> getChipEditInfo(int n) override;
    void setChipEditValue(int n, EditInfo &ei) override;
};
