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

#include "../core/CircuitElm.h"
#include "Diode.h"
#include "JunctionCapacitor.h"
#include "ThyristorSwitch.h"

// Silicon-Controlled Rectifier
// 3 nodes, 1 internal node
// 0 = anode, 1 = cathode, 2 = gate
// 0, 3 = variable resistor
// 3, 1 = diode
// 2, 1 = 50 ohm resistor
//
// The original model switches the variable resistor between two values, on every
// subiteration, which fails to converge if neither one is consistent (with a load on
// the cathode, say, so that turning on takes away the gate current).
//
// The v2 model (FLAG_V2) has one more internal node and a gate junction:
// 2, 4 = gate series resistance
// 4, 1 = diode
// 0, 4 = junction capacitance
// Its resistor is a ThyristorSwitch, which can settle part way on.

class SCRElm : public CircuitElm {
public:
    bool showPropertiesOnCreate() override { return false; }
    ELM_CLASS(SCRElm)
    static constexpr int anode = 0;
    static constexpr int cnode = 1;
    static constexpr int gnode = 2;
    static constexpr int inode = 3;
    static constexpr int gjnode = 4;
    static constexpr int FLAG_GATE_FIX = 1;
    static constexpr int FLAG_V2 = 2;
    static constexpr double gateSeriesResistance = 5;

    Diode diode;
    Diode gateDiode;
    ThyristorSwitch v2switch;
    JunctionCapacitor junctionCap;
    int dir = 0;

    SCRElm(int xx, int yy);
    SCRElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st);

    void setDefaults();
    void setup();
    bool isV2() { return (flags & FLAG_V2) != 0; }
    bool nonLinear() override { return true; }
    void reset() override;
    int getDumpType() override { return 177; }
    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void dumpXmlState(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;

    double ia = 0;
    double ic = 0;
    double ig = 0;
    double curcount_a = 0;
    double curcount_c = 0;
    double curcount_g = 0;
    double lastvac = 0;
    double lastvag = 0;
    double gresistance;
    double triggerI;
    double holdingI;

    static constexpr int hs = 8;
    Polygon poly;
    std::vector<Point> cathode;
    std::vector<Point> gate;

    bool applyGateFix() { return (flags & FLAG_GATE_FIX) != 0; }
    void setPoints() override;
    void draw(Graphics &g) override;
    double getCurrentIntoNode(int n) override;
    double getCurrent() override { return ia; }
    Point getPost(int n) override { return (n == 0) ? point1 : (n == 1) ? point2 : gate[1]; }
    int getPostCount() override { return 3; }
    int getInternalNodeCount() override { return isV2() ? 2 : 1; }
    double getPower() override;

    double aresistance;

    void stamp() override;
    void startIteration() override;
    void stepFinished() override;
    void doStepV2();
    void doStep() override;
    void getInfo(std::vector<std::string> &arr) override;
    void calculateCurrent() override;
    std::optional<EditInfo> getEditInfo(int n) override;
    void setEditValue(int n, EditInfo &ei) override;
    void fixEnds();
    Rectangle getFlipBounds() override;
    void flipX(int c2, int count) override;
    void flipY(int c2, int count) override;
    void flipXY(int c2, int count) override;
};
