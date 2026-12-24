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

#include <memory>

#include "../core/MosfetModel.h"
#include "../core/TransistorModel.h"
#include "CompositeElm.h"

class MosfetElm;
class TransistorElm;
class DiodeElm;

// IGBT, modeled as an N-channel MOSFET driving the base of a low-gain PNP transistor.  The PNP's
// emitter is the IGBT's collector, so there's a diode drop when it's on.  When it turns off, the
// charge stored in the PNP's base has no way out but to recombine, which gives the tail current.
class IGBTElm : public CompositeElm {
public:
    ELM_CLASS(IGBTElm)
    // node 0 = gate
    // node 1 = collector
    // node 2 = emitter

    static constexpr int FLAG_DIODE = 2;
    static constexpr int FLAG_FLIP = 4;

    double threshold = 5;
    double beta = 5;      // of the MOSFET (A/V^2)
    double pnpGain = .5;  // beta of the PNP, which carries gain/(1+gain) of the current
    // these are 0 (ideal) by default.  500ns, 1nF and 30pF or so are realistic for a 20A part
    double tailTime = 0;  // time constant of the tail current
    double capGE = 0;
    double capGC = 0;

    IGBTElm(int xx, int yy);
    IGBTElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st);
    ~IGBTElm() override;

    bool hasDiode() { return hasFlag(FLAG_DIODE); }
    void reset() override;
    int getDumpType() override { return 444; }
    std::string getXmlDumpType() override { return "IGBT"; }
    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;
    void setPoints() override;
    void addRoutingObstacle(WireRouter &router) override;
    void draw(Graphics &g) override;
    // collector current, and collector-emitter voltage
    double getCurrent() override { return -getCurrentIntoNode(1); }
    double getVoltageDiff() override { return nodes[1]->v - nodes[2]->v; }
    bool canViewInScope() override { return true; }
    std::string getElmType() override { return "IGBT"; }
    void getInfo(std::vector<std::string> &arr) override;
    bool showPropertiesOnCreate() override { return false; }
    std::optional<EditInfo> getEditInfo(int n) override;
    void setEditValue(int n, EditInfo &ei) override;
    void flipX(int c2, int count) override;
    void flipY(int c2, int count) override;
    void flipXY(int xmy, int count) override;

private:
    MosfetElm *mosfet = nullptr;
    TransistorElm *pnp = nullptr;
    DiodeElm *diode = nullptr;
    // the models the elements inside use.  These aren't in the model registries, so they don't
    // show up in lists of models or get saved
    std::unique_ptr<MosfetModel> mosfetModel;
    std::unique_ptr<TransistorModel> pnpModel;

    static constexpr int hs = 16;
    std::vector<Point> coll, emit, gate, rect, diodeLeads, diodeCathode;
    Polygon rectPoly, arrowPoly, diodePoly;
    double curcount_c = 0, curcount_e = 0, curcount_g = 0, curcount_d = 0;

    void setup();
    void setParameters();
};
