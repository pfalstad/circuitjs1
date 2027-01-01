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

class OpAmpElm : public CircuitElm {
public:
    bool showPropertiesOnCreate() override { return false; }
    ELM_CLASS(OpAmpElm)
    void addRoutingObstacle(WireRouter &wr) override;
    int opsize = 2;
    int opheight = 16;
    int opwidth = 26;
    int opaddtext = 0;
    double maxOut;
    double minOut;
    double gain = 100000;
    double gbw;
    static constexpr int FLAG_SWAP = 1;
    static constexpr int FLAG_SMALL = 2;
    static constexpr int FLAG_LOWGAIN = 4;
    static constexpr int FLAG_GAIN = 8;
    std::vector<Point> in1p, in2p, textp;
    Polygon triangle;
    Font plusFont;

    // The output is an ideal voltage source up to this current (A).  Past it, the output voltage
    // sags by overloadResistance ohms.  Without that, an output driving a PN junction into another
    // ideal source has no finite solution, and ends in a singular matrix (sharpie7#1014).
    // Iterations that haven't converged yet can have big currents even if the real ones are small
    // (250A in delta-pwm.txt).  A limit below that is harmless, but changes which random numbers
    // are used, and so the exact waveforms that test expects
    static constexpr double overloadCurrent = 1000;
    static constexpr double overloadResistance = 1e-3;

    double lastvd = 0;
    int lastOverload = 0;  // 1 or -1 (the sign of the current) if overloaded, else 0
    double savedVd = 0;
    bool justLoaded = false;

    // In the linear region, a circuit with net positive feedback has an equilibrium that a real
    // op-amp would move away from, but we have no dynamics to do that, so we'd stay there forever
    // (sharpie7#1009).  So when we converge in the linear region, check for that, and go to one of
    // the limits instead.  There's no need to check again until we leave the linear region, or the
    // circuit is stamped again (when a switch changes, for example)
    bool stabilityChecked = false;
    int forceLimit = 0;    // 1 or -1 to go to that limit in the next iteration, else 0
    int limitsTried = 0;   // in this time step
    double lastVout = 0;   // at the end of the last time step

    // With net positive feedback, leaving one limit for the linear region gives a solution back past
    // the limit we left, so we'd go back and forth between them.  There's no solution on that side,
    // so go to the other limit.  (Only once per time step, in case that's wrong because of some other
    // nonlinear element; after that, doStep() picks randomly)
    int region = 0;         // in the last iteration: 1 or -1 if at that limit, 0 if linear
    int leftLimit = 0;      // the limit we were at just before the last iteration, if it was linear
    bool switched = false;  // already done in this time step

    OpAmpElm(int xx, int yy);
    OpAmpElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st);

    void setGain();
    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;
    void dumpXmlState(XmlElement *doc, XmlElement *elem) override;
    void reset() override;
    bool nonLinear() override { return true; }
    double getPower() override { return nodes[2]->v * current; }
    void setSize(int s);
    void setPoints() override;
    int getPostCount() override { return 3; }
    Point getPost(int n) override;
    int getVoltageSourceCount() override { return 1; }
    void startIteration() override;
    // response is the change in output voltage per volt added to it, 1/(1-loop gain).  If it's
    // negative, the loop gain is more than 1.  Returns true if we need to keep iterating
    bool checkStability(double response);
    void stamp() override;
    bool isConverged() override;
    // 1 or -1 (the sign of the current) if overloaded, else 0.
    // current is from the last iteration, and is positive flowing into the output
    int getOverload() const { return std::abs(current) > overloadCurrent ? (current > 0 ? 1 : -1) : 0; }
    void doStep() override;
    // there is no current path through the op-amp inputs, but there
    // is an indirect path through the output to ground.
    bool validate() override { return validateRailNode(2); }
    bool getConnection(int, int) override { return false; }
    bool getMatrixConnection(int, int) override { return true; }
    bool hasGroundConnection(int n1) override { return n1 == 2; }
    double getVoltageDiff() override { return nodes[2]->v - nodes[1]->v; }
    int getDumpType() override { return 'a'; }
    double getCurrentIntoNode(int n) override { return n == 2 ? -current : 0; }
    void flipX(int c2, int count) override;
    void flipY(int c2, int count) override;
    void flipXY(int xmy, int count) override;
    void draw(Graphics &g) override;
    void getInfo(std::vector<std::string> &arr) override;
    int getShortcut() override { return 'a'; }
    std::optional<EditInfo> getEditInfo(int n) override;
    void setEditValue(int n, EditInfo &ei) override;
};

class OpAmpSwapElm : public OpAmpElm {
public:
    ELM_CLASS(OpAmpSwapElm)
    OpAmpSwapElm(int xx, int yy) : OpAmpElm(xx, yy) { flags |= FLAG_SWAP; }
    std::string getDumpClassName() const override { return "OpAmpElm"; }
    int getShortcut() override { return 'A'; }
};
