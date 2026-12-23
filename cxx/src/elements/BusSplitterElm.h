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

// splits a bus into its lines, or into several narrower buses.  It's drawn as a chip, or if
// compact, as just a line, which is a chip whose box has no width
class BusSplitterElm : public ChipElm {
public:
    ELM_CLASS(BusSplitterElm)
    static constexpr int FLAG_COMPACT = 1 << 1;

    // "bits" (inherited from ChipElm) is the number of outputs, since that's what it means in
    // files without bitsPerOutput: one output per bit
    int bitsPerOutput = 1;
    std::vector<double> currents;

    CHIP_CONSTRUCTORS(BusSplitterElm, ChipElm)
    std::string getChipName() override { return "Bus Splitter"; }
    bool needsBits() override { return true; }
    bool isCompact() { return hasFlag(FLAG_COMPACT); }
    bool allowsPinLayout() override { return !isCompact(); }
    int getTotalBits() { return bits * bitsPerOutput; }
    void setupPins() override;
    int getPostCount() override { return getTotalBits() * 2; }
    int getBusWidth() override { return getTotalBits(); }
    int getVoltageSourceCount() override { return 0; }
    // bus pin i connects to output pin i+totalBits
    bool getConnection(int n1, int n2) override { return std::abs(n1 - n2) == getTotalBits(); }
    bool isBusSplitterElm() override { return true; }
    bool isWireEquivalent() override { return true; }
    bool isRemovableWire() override { return true; }
    // bus bit n connects to output pin n+totalBits
    std::optional<Point> getConnectedPost(int n) override { return getPost(n + getTotalBits()); }
    double getCurrentIntoNode(int n) override;
    void setWireCurrent(int bit, double c) override;
    // an output's label has the bits it has, so it doesn't need their number too
    std::string getPinLabel(int n) override { return n == 0 ? ChipElm::getPinLabel(n) : pins[n].text; }
    void setPoints() override;
    double getMouseDistance(int gx, int gy) override;
    void draw(Graphics &g) override;
    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;
    int getDumpType() override { return 433; }
    std::string getXmlDumpType() override { return "bs"; }
    std::optional<EditInfo> getChipEditInfo(int n) override;
    void setChipEditValue(int n, EditInfo &ei) override;

private:
    // the ends of the line, which is the chip's box, but only going half as far past the first
    // and last outputs
    void getLineEnds(Point &p1, Point &p2);
    // where a pin meets the line
    Point getLead(const Pin &p);
    void drawNumbers(Graphics &g);
};
