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

// 3 nodes, 2 internal nodes
// 1 = MT1, 0 = MT2, 2 = gate
// 3 = internal node between MT1 and MT2 (mtinode)
// 1,3 = variable resistor
// 3,0 = back-to-back diodes
// 2,1 = resistor
//
// The original model turns on and off once a time step, so it can switch back and forth
// forever if neither one is consistent.  The v2 model (FLAG_V2) uses a ThyristorSwitch for the
// variable resistor, which can settle part way on.  It also has one more internal node and
// gate junctions:
// 2,4 = gate series resistance
// 4,1 = back-to-back diodes
// 0,4 = junction capacitance
// MT1 and MT2 are nodes 1 and 0 (instead of 0 and 1) so that MT1 will be at the bottom when drawn bottom-to-top

class TriacElm : public CircuitElm {
public:
    bool showPropertiesOnCreate() override { return false; }
    ELM_CLASS(TriacElm)
    static constexpr int mt1node = 1;
    static constexpr int mt2node = 0;
    static constexpr int gnode = 2;
    static constexpr int mtinode = 3;
    static constexpr int gjnode = 4;
    static constexpr int FLAG_V2 = 2;

    static constexpr double gateSeriesResistance = 5;

    Diode diode03;
    Diode diode30;
    Diode gateDiode41;
    Diode gateDiode14;
    ThyristorSwitch v2switch;
    JunctionCapacitor junctionCap;
    bool state = false;

    double i1 = 0;
    double i2 = 0;
    double ig = 0;
    double curcount_1 = 0;
    double curcount_2 = 0;
    double curcount_g = 0;
    double cresistance = 0;
    double triggerI = 0;
    double holdingI = 0;
    double aresistance = 0;

    TriacElm(int xx, int yy);
    TriacElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st);

    void setDefaults();
    void setup();
    bool isV2() { return (flags & FLAG_V2) != 0; }
    bool nonLinear() override { return true; }
    void reset() override;
    int getDumpType() override { return 206; }
    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void dumpXmlState(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;

    static constexpr int hs = 8;
    std::vector<Polygon> arrows;
    std::vector<Point> plate1, plate2, gate;

    void setPoints() override;
    void draw(Graphics &g) override;
    Point getPost(int n) override { return (n == 0) ? point1 : (n == 1) ? point2 : gate[1]; }
    double getCurrentIntoNode(int n) override;
    int getPostCount() override { return 3; }
    int getInternalNodeCount() override { return isV2() ? 2 : 1; }
    void stamp() override;
    void startIteration() override;
    void stepFinished() override;
    void doStep() override;
    void getInfo(std::vector<std::string> &arr) override;
    void calculateCurrent() override;
    double getPower() override;
    std::optional<EditInfo> getEditInfo(int n) override;
    void setEditValue(int n, EditInfo &ei) override;
    bool canViewInScope() override { return true; }
    double getVoltageDiff() override { return nodes[mt2node]->v - nodes[mt1node]->v; }
    double getCurrent() override { return i2; }
};
