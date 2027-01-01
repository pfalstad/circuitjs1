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

#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "CircuitMatrix.h"
#include "CircuitNode.h"
#include "Point.h"
#include "VoltageSource.h"

class CircuitElm;
class SimApp;

struct WireSegment {
    CircuitElm *wire;
    int bit;
    std::string endpoint0;
    std::optional<std::string> endpoint1;  // string keys for each endpoint
    std::vector<CircuitElm *> neighbors;        // position-based neighbors
    std::vector<WireSegment *> labelNeighbors;  // neighbors at shared label endpoint
    int post = 0;         // 0 or 1: which endpoint was used for current calc
    double current = 0;   // set by calcWireCurrents, for label neighbor use
    // for a label on a pin of the subcircuit being viewed: the subcircuit and the post, whose
    // current comes into the label's node from outside
    CircuitElm *pinElm = nullptr;
    int pinPost = 0;

    WireSegment(CircuitElm *w, int b, std::string ep0, std::optional<std::string> ep1)
        : wire(w), bit(b), endpoint0(std::move(ep0)), endpoint1(std::move(ep1)) {}
};

struct RoutedWireConnection {
    CircuitElm *wire;  // RoutedWireElm
    int wirePost;      // which post of the RoutedWireElm (0 or 1)
    int elmPost;       // which post of the non-routed element
};

struct NodeMapEntry {
    NodeRef node;
    NodeMapEntry() = default;
    explicit NodeMapEntry(NodeRef n) : node(std::move(n)) {}
};

// what the simulator asks the test runner (TestManager) while a test runs or is recorded
class TestHooks {
public:
    virtual ~TestHooks() = default;
    // time steps per batch while testing or recording, 0 otherwise
    virtual int fixedStepsPerFrame() = 0;
    // shorten the time step to land exactly on the next switch event or the end of the test
    virtual double clampTimeStep(double t, double timeStep) = 0;
    // called after each time step; returns true to end the batch
    virtual bool checkTime() = 0;
    // a switch was toggled, by the user or a test
    virtual void recordSwitchToggle(CircuitElm *ce) = 0;
};

class SimulationManager {
public:
    SimApp *app;
    static SimulationManager *theSim;
    // set by TestManager
    static TestHooks *testHooks;
    // time steps since reset, so that with a fixed number of steps per batch while testing,
    // the batches always end at the same steps
    long stepsSinceReset = 0;

    // this is different than the main elmList; it has CompositeElm child elms in it
    std::vector<CircuitElm *> elmList;

    std::vector<NodeRef> nodeList;
    std::vector<std::unique_ptr<VoltageSource>> voltageSources;

    // matrices are kept alive after stop() (nodes still point into them); matricesValid
    // plays the part of the TS version's "matrices == null" check
    std::vector<std::unique_ptr<CircuitMatrix>> matrices;
    bool matricesValid = false;
    bool circuitNonLinear = false;
    int voltageSourceCount = 0;
    bool needsStamp = false;

    // mapping from elements to connected routed wires
    std::unordered_map<CircuitElm *, std::vector<RoutedWireConnection>> routedWireMap;
    // elements that do something at each point in a time step.  Many, like wires and resistors, don't
    std::vector<CircuitElm *> startIterationElms;
    std::vector<CircuitElm *> doStepElms;
    std::vector<CircuitElm *> stepFinishedElms;
    void clearStepLists();
    double t = 0;

    // Solver type: 0=Auto, 1=Dense, 2=Sparse
    static constexpr int SOLVER_AUTO = 0;
    static constexpr int SOLVER_DENSE = 1;
    static constexpr int SOLVER_SPARSE = 2;
    // SOLVER_AUTO uses the sparse solver for matrices with at least this many rows.  (Found by timing
    // both on the matrices of the example circuits, in the web version)
    static constexpr int SPARSE_MIN_SIZE = 6;
    int solverType = SOLVER_AUTO;

    // current timestep (time between iterations)
    double timeStep = 0;
    // maximum timestep (== timeStep unless we reduce it because of trouble converging)
    double maxTimeStep = 0;
    double minTimeStep = 0;
    // accumulated time since we incremented timeStepCount
    double timeStepAccum = 0;
    // incremented each time we advance t by maxTimeStep
    long timeStepCount = 0;
    bool adjustTimeStep = false;
    double lastIterTime = 0;

    bool converged = false;
    int subIterations = 0;

    std::vector<int> unconnectedNodes;
    std::vector<CircuitElm *> nodesWithGroundConnection;
    int nodesWithGroundConnectionCount = 0;

    // info about each wire segment and its neighbors, used to calculate wire currents
    std::vector<std::unique_ptr<WireSegment>> wireInfoList;
    // when viewing a subcircuit, wireInfoList is for its insides, and this is for the main circuit,
    // whose wire currents we need too: they give the current in each of the viewed subcircuit's
    // pins when some are connected inside (see CompositeElm::getInternalWireSegments())
    std::vector<std::unique_ptr<WireSegment>> outerWireInfoList;

    std::vector<Point> busMismatchList;

    explicit SimulationManager(SimApp *a);

    static void console(const std::string &text);

    void resetTime() { t = timeStepAccum = 0; timeStepCount = 0; stepsSinceReset = 0; }
    void resetNodes();
    CircuitNode *getCircuitNode(int n);
    CircuitElm *getElm(int n);

    void detectBusWidths() { detectBusWidthsForList(elmList); }
    void detectBusWidthsForList(std::vector<CircuitElm *> &list);
    void calculateWireClosure();
    void calculateWireClosureForList(std::vector<CircuitElm *> &list, bool uiList);
    void assignUiWireNodes();
    // viewed is the subcircuit whose insides wireInfoList is for, if any
    bool calcWireInfo(CircuitElm *viewed);
    // whether the current into post n of ce (a neighbor of a wire segment) is known yet
    bool isNeighborCurrentKnown(CircuitElm *ce, int n);
    // find a segment, among the unresolved ones in wireInfoList from index start on, that lies on
    // a loop, so calcWireInfo() can cut it
    int findWireLoopSegment(int start, const std::unordered_set<std::string> &extLabels);
    // find the wire segments needed to calculate the currents of some elements: their own (if they're
    // wires, or have wires inside), and all those that they depend on.  They're returned in
    // the order they need to be calculated in
    std::vector<WireSegment *> findWireSegmentsFor(const std::unordered_set<CircuitElm *> &elms);
    void calcWireCurrentsForList(std::vector<std::unique_ptr<WireSegment>> &list);
    void calcWireCurrent(WireSegment &ws);
    void setGroundNode(bool subcircuit);
    void makeNodeList();
    void addChildElms(std::vector<CircuitElm *> &list);
    void findUnconnectedNodes();
    void calculateClosures();
    void connectUnconnectedNodes();
    bool validateCircuit();
    void analyzeCircuit();
    bool preStampCircuit(bool subcircuit);
    // make a subcircuit model from the circuit (or the selection); see GetCircuitAsSubcircuit.cpp
    std::shared_ptr<class SubcircuitModel> getCircuitAsComposite();
    void preStampAndStampCircuit();
    void stampCircuit();
    void makePostDrawList();
    void stop(const std::string &s, CircuitElm *ce);

    // control voltage source vs with voltage from n1 to n2 (must
    // also call stampVoltageSource())
    void stampVCVS(const NodeRef &n1, const NodeRef &n2, double coef, VoltageSource *vs);
    // stamp independent voltage source #vs, from n1 to n2, amount v
    void stampVoltageSource(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs, double v);
    // use this if the amount of voltage is going to be updated in doStep(), by updateVoltageSource()
    void stampVoltageSource(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs);
    void stampVoltageSourceVS(VoltageSource *vs, double v);
    // update voltage source in doStep()
    void updateVoltageSource(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs, double v);
    void stampResistor(const NodeRef &n1, const NodeRef &n2, double r);
    void stampConductance(const NodeRef &n1, const NodeRef &n2, double r0);
    // specify that current from cn1 to cn2 is equal to voltage from vn1 to vn2, divided by g
    void stampVCCurrentSource(const NodeRef &cn1, const NodeRef &cn2, const NodeRef &vn1, const NodeRef &vn2, double g);
    void stampCurrentSource(const NodeRef &n1, const NodeRef &n2, double i);
    // stamp a current source from n1 to n2 depending on current through vs
    void stampCCCS(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs, double gain);
    // stamp value x in row i, column j, meaning that a voltage change
    // of dv in node j will increase the current into node i by x dv.
    void stampMatrix(const NodeRef &i, const NodeRef &j, double x);
    // stamp from voltage source row to node column
    void stampMatrixNV(VoltageSource *i, const NodeRef &j, double x);
    // stamp from node row to voltage source column
    void stampMatrixVN(const NodeRef &i, VoltageSource *j, double x);
    // stamp voltage source to voltage source
    void stampMatrixVV(VoltageSource *i, VoltageSource *j, double x);
    // stamp value x on the right side of row i, representing an
    // independent current source flowing into node i
    void stampRightSide(const NodeRef &n, double x);
    void stampRightSideVS(VoltageSource *vs, double x);
    // indicate that the values on the left side of row change in doStep() (no-ops)
    void stampNonLinear(const NodeRef &) {}
    void stampNonLinearVS(VoltageSource *) {}

    // time steps per second of real time that the speed bar asks for
    double getSpeedBarStepRate();
    // time steps per second of real time that we're trying for.  It's no more than real time if we're
    // playing live audio
    double getStepRate();
    std::vector<class AudioOutputElm *> getAudioOutputs();
    void runCircuit(bool didAnalyze);
    void applySolvedRightSide(CircuitMatrix &m);
    // op-amps that want checkStability() called if this iteration has converged
    std::vector<class OpAmpElm *> stabilityChecks;
    void requestStabilityCheck(class OpAmpElm *ce) { stabilityChecks.push_back(ce); }
    bool leaveUnstablePoint();
    void setNodeVoltages(CircuitMatrix &m, const std::vector<double> &nv);
    void calcWireCurrents();

    double getLabeledNodeVoltage(const std::string &name);

    static void invertMatrix(std::vector<std::vector<double>> &a, int n);
    // decide which solver to use for a matrix, when it's first factored
    static void chooseSolver(CircuitMatrix &cm);
    static bool lu_factor(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt, CircuitMatrix &cm);
    static bool lu_factor_dense(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt);
    static void lu_solve(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt,
                         std::vector<double> &b, CircuitMatrix &cm);
    static void lu_solve_dense(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt,
                               std::vector<double> &b);

    static std::string pointKey(const Point &p) {
        return std::to_string(p.x) + "," + std::to_string(p.y) + "," + std::to_string(p.z);
    }

private:
    // the last one that returned false from isConverged()
    CircuitElm *unconvergedElm = nullptr;
    // check if all elements have converged after an iteration, so we don't need another one just to find
    // that out
    bool allConverged(int subiter);

    using PointMap = std::map<Point, std::shared_ptr<NodeMapEntry>>;

    // map points to node numbers
    PointMap nodeMap;
    // separate node map for UI element list (when viewing composite internals)
    PointMap uiNodeMap;

    // the element list that wireInfoList was built from
    std::unordered_set<CircuitElm *> wireInfoElmSet;
    // tracks which (element, bit) pairs have been resolved in calcWireInfo
    std::unordered_map<CircuitElm *, std::set<int>> wireInfoResolved;

    PointMap nmToPointMap(std::unordered_map<std::string, std::shared_ptr<NodeMapEntry>> &nm,
                          std::vector<CircuitElm *> &list);
    static NodeMapEntry *getFromPointMap(PointMap &map, const Point &pt);
    bool isWireInfoResolved(CircuitElm *ce, int bit);
    void setWireInfoResolved(CircuitElm *ce, int bit);
};
