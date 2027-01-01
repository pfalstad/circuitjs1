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

#include "SimulationManager.h"
#include "Locale.h"

#include <algorithm>
#include <cmath>
#include <iostream>

#include "CircuitElm.h"
#include "JsNumber.h"
#include "SimApp.h"
#include "../elements/AudioOutputElm.h"
#include "../elements/GroundElm.h"
#include "../elements/LabeledNodeElm.h"
#include "../elements/OpAmpElm.h"
#include "../elements/RoutedWireElm.h"
#include "../elements/SubcircuitElm.h"
#include "../elements/WireElm.h"

NodeRef CircuitNode::ground = std::make_shared<CircuitNode>();
SimulationManager *SimulationManager::theSim = nullptr;
TestHooks *SimulationManager::testHooks = nullptr;

void VoltageSource::assignMatrix() {
    if (n1 && n1 != CircuitNode::ground && n1->matrix != nullptr)
        matrix = n1->matrix;
    else if (n2 && n2 != CircuitNode::ground && n2->matrix != nullptr)
        matrix = n2->matrix;
    else
        matrix = elm->getNode(elm->getPostCount() - 1)->matrix;
    if (matrix == nullptr)
        std::cerr << "null matrix! " << elm->getClassName() << "\n";
}

SimulationManager::SimulationManager(SimApp *a) : app(a) {
    theSim = this;
}

void SimulationManager::console(const std::string &text) {
    std::cerr << text << "\n";
}

// zero all node voltages; nodes are shared between elements so this must be done
// centrally rather than per-element
void SimulationManager::resetNodes() {
    for (auto &cn : nodeList)
        cn->v = 0;
}

CircuitNode *SimulationManager::getCircuitNode(int n) {
    if (n >= (int) nodeList.size())
        return nullptr;
    return nodeList[n].get();
}

CircuitElm *SimulationManager::getElm(int n) {
    if (n >= (int) elmList.size())
        return nullptr;
    return elmList[n];
}

static std::string xyKey(const Point &p) {
    return std::to_string(p.x) + "," + std::to_string(p.y);  // z=0 for map key
}

// detect bus widths for wires based on connected elements
void SimulationManager::detectBusWidthsForList(std::vector<CircuitElm *> &list) {
    busMismatchList.clear();
    std::unordered_map<std::string, int> widthMap;
    for (CircuitElm *ce : list) {
        if (ce->isRemovableWire())
            continue;
        for (int j = 0; j < ce->getPostCount(); j++) {
            int w = ce->getPostWidth(j);
            if (w > 1) {
                Point pt = ce->getPost(j);
                std::string key = xyKey(pt);
                auto it = widthMap.find(key);
                if (it != widthMap.end() && it->second != w)
                    busMismatchList.push_back(pt);
                if (it == widthMap.end() || w > it->second)
                    widthMap[key] = w;
            }
        }
    }
    // propagate bus widths through wire chains and matching labels until stable
    std::unordered_map<std::string, int> labelWidthMap;
    bool changed = true;
    while (changed) {
        changed = false;
        for (CircuitElm *ce : list) {
            if (ce->isWireElm()) {
                WireElm *wire = static_cast<WireElm *>(ce);
                std::string k1 = xyKey(wire->point1);
                std::string k2 = xyKey(wire->point2);
                auto i1 = widthMap.find(k1);
                auto i2 = widthMap.find(k2);
                std::optional<int> w1, w2;
                if (i1 != widthMap.end()) w1 = i1->second;
                if (i2 != widthMap.end()) w2 = i2->second;
                int w = 1;
                if (w1) w = *w1;
                if (w2 && *w2 > w) w = *w2;
                if (w != wire->busWidth) {
                    wire->busWidth = w;
                    wire->currents.assign(w > 1 ? w : 0, 0.0);
                    wire->allocNodes();
                    changed = true;
                }
                if (w > 1) {
                    if (!w1 || *w1 < w) { widthMap[k1] = w; changed = true; }
                    if (!w2 || *w2 < w) { widthMap[k2] = w; changed = true; }
                }
            }
            else if (ce->isLabeledNodeElm()) {
                LabeledNodeElm *ln = static_cast<LabeledNodeElm *>(ce);
                // get max width from position map and label name map
                std::string k = xyKey(ln->point1);
                auto iw = widthMap.find(k);
                auto il = labelWidthMap.find(ln->text);
                std::optional<int> w, lw;
                if (iw != widthMap.end()) w = iw->second;
                if (il != labelWidthMap.end()) lw = il->second;
                int bw = 1;
                if (w) bw = *w;
                if (lw && *lw > bw) bw = *lw;
                if (bw != ln->busWidth) {
                    ln->busWidth = bw;
                    ln->currents.assign(bw > 1 ? bw : 0, 0.0);
                    ln->allocNodes();
                    changed = true;
                }
                if (bw > 1) {
                    if (!w || *w < bw) { widthMap[k] = bw; changed = true; }
                    if (!lw || *lw < bw) { labelWidthMap[ln->text] = bw; changed = true; }
                }
            } else if (ce->isBusSplitterElm()) {
                // its posts are the bus's, and then each output's, which are also buses if they
                // have more than one bit
                int total = ce->getBusWidth();
                for (int j = 0; j < ce->getPostCount(); j += ce->getPostWidth(j)) {
                    int bw = ce->getPostWidth(j);
                    if (j >= total && bw == 1)
                        break;
                    Point post = ce->getPost(j);
                    std::string p = xyKey(post);
                    auto it = widthMap.find(p);
                    if (it != widthMap.end() && it->second != bw)
                        busMismatchList.push_back(post);
                    if (it == widthMap.end() || it->second < bw) {
                        widthMap[p] = bw;
                        changed = true;
                    }
                }
            }
        }
    }
    // check for width mismatches: compare each non-wire element's post width
    // against the propagated widthMap.  this catches both direct and wire-mediated mismatches.
    for (CircuitElm *ce : list) {
        if (ce->isRemovableWire())
            continue;
        for (int j = 0; j < ce->getPostCount(); j++) {
            int w = ce->getPostWidth(j);
            if (w > 1) {
                Point pt = ce->getPost(j);
                auto it = widthMap.find(xyKey(pt));
                if (it != widthMap.end() && it->second != w)
                    busMismatchList.push_back(pt);
            }
        }
    }
}

// find groups of nodes connected by wire equivalents and map them to the same node.  this speeds things
// up considerably by reducing the size of the matrix.  We do this for wires, labeled nodes, and ground.
// The actual node we map to is not assigned yet.  Instead we map to the same NodeMapEntry.
void SimulationManager::calculateWireClosure() {
    LabeledNodeElm::resetNodeList();
    GroundElm::resetNodeList();
    calculateWireClosureForList(elmList, false);
}

// run wire closure on a given element list.  if uiList is true (the elements of a subcircuit being
// viewed), labeled nodes are connected to the other labels with the same name in the list, and grounds
// to the first ground in the list, rather than through LabeledNodeElm::labelList and
// GroundElm::firstGround, which hold the main circuit's (in its coordinates).
void SimulationManager::calculateWireClosureForList(std::vector<CircuitElm *> &list, bool uiList) {
    std::unordered_map<std::string, std::shared_ptr<NodeMapEntry>> nm;
    std::unordered_map<std::string, Point> uiLabels;
    std::optional<Point> uiFirstGround;
    wireInfoList.clear();
    wireInfoElmSet = std::unordered_set<CircuitElm *>(list.begin(), list.end());

    // put the points with keys k0 and k1 on the same node
    auto join = [&nm](const std::string &k0, const std::string &k1) {
        std::shared_ptr<NodeMapEntry> cn, cn2;
        auto it0 = nm.find(k0);
        if (it0 != nm.end())
            cn = it0->second;
        auto it1 = nm.find(k1);
        if (it1 != nm.end())
            cn2 = it1->second;
        if (cn && cn2) {
            if (cn == cn2)
                return;
            // merge nodes; go through map and change all keys pointing to cn2 to point to cn
            for (auto &kv : nm)
                if (kv.second == cn2)
                    kv.second = cn;
        } else if (cn) {
            nm[k1] = cn;
        } else if (cn2) {
            nm[k0] = cn2;
        } else {
            // new entry
            cn = std::make_shared<NodeMapEntry>();
            nm[k0] = cn;
            nm[k1] = cn;
        }
    };

    for (CircuitElm *ce : list) {
        if (!ce->isRemovableWire()) {
            // posts connected inside an element (a subcircuit's pins on one node) act like wires
            size_t n0 = wireInfoList.size();
            ce->getInternalWireSegments(wireInfoList);
            for (size_t j = n0; j < wireInfoList.size(); j++)
                join(wireInfoList[j]->endpoint0, *wireInfoList[j]->endpoint1);
            continue;
        }
        ce->getWireSegments(wireInfoList);

        // for bus wires/labels, merge each bit's endpoints; for others, just one pair
        int bw = ce->getBusWidth();
        for (int j = 0; j < bw; j++) {
            Point p0 = ce->getPost(j);
            std::string k0 = pointKey(p0);
            std::shared_ptr<NodeMapEntry> cn;
            auto it0 = nm.find(k0);
            if (it0 != nm.end())
                cn = it0->second;

            // what post are we connected to
            std::optional<Point> p1;
            if (uiList && ce->isLabeledNodeElm()) {
                // first label with this name: remember its post; later ones connect to it
                std::string key = static_cast<LabeledNodeElm *>(ce)->labelKey(j);
                auto lit = uiLabels.find(key);
                if (lit != uiLabels.end())
                    p1 = lit->second;
                else
                    uiLabels.emplace(key, p0);
            } else if (uiList && ce->isGroundElm()) {
                p1 = uiFirstGround;
                if (!p1)
                    uiFirstGround = p0;
            } else
                p1 = ce->getConnectedPost(j);
            if (!p1) {
                // no connected post (true for labeled node the first time it's encountered, or ground)
                if (!cn)
                    nm[k0] = std::make_shared<NodeMapEntry>();
                continue;
            }
            join(k0, pointKey(*p1));
        }
    }

    if (uiList)
        uiNodeMap = nmToPointMap(nm, list);
    else
        nodeMap = nmToPointMap(nm, list);
}

// convert string-key map to Point-key map by scanning element posts
SimulationManager::PointMap SimulationManager::nmToPointMap(
        std::unordered_map<std::string, std::shared_ptr<NodeMapEntry>> &nm, std::vector<CircuitElm *> &list) {
    PointMap result;
    for (CircuitElm *ce : list) {
        int bw = ce->isRemovableWire() ? ce->getBusWidth() : ce->getPostCount();
        for (int j = 0; j < bw; j++) {
            Point p = ce->getPost(j);
            auto it = nm.find(pointKey(p));
            if (it != nm.end())
                result[p] = it->second;
        }
        // also check connectedPost
        if (ce->isRemovableWire()) {
            for (int j = 0; j < ce->getBusWidth(); j++) {
                std::optional<Point> p = ce->getConnectedPost(j);
                if (!p)
                    continue;
                auto it = nm.find(pointKey(*p));
                if (it != nm.end())
                    result[*p] = it->second;
            }
        }
    }
    return result;
}

NodeMapEntry *SimulationManager::getFromPointMap(PointMap &map, const Point &pt) {
    auto it = map.find(pt);
    return it == map.end() ? nullptr : it->second.get();
}

// assign nodes to UI wires (which aren't part of simulation) based on neighboring non-wire elements
// that already have nodes assigned by makeNodeList.  also add wire links to nodeList so calcWireInfo works.
void SimulationManager::assignUiWireNodes() {
    std::vector<CircuitElm *> &uiList = *app->uiElmList;

    // build point-to-node map from non-wire elements in UI list,
    // and add their links to nodeList so calcWireInfo can find neighbors
    // and so setNodeVoltages() updates their volts[] for display
    for (CircuitElm *ce : uiList) {
        if (ce->isRemovableWire())
            continue;
        for (int j = 0; j != ce->getPostCount(); j++) {
            Point pt = ce->getPost(j);
            NodeMapEntry *nme = getFromPointMap(uiNodeMap, pt);
            const NodeRef &cn = ce->getNode(j);
            if (nme != nullptr && !nme->node && cn)
                nme->node = cn;
            // always link non-wire elements to nodeList so their volts[]
            // get updated, even if the post isn't at a wire endpoint
            if (cn)
                cn->links.push_back({j, ce});
        }
    }

    // labels for the viewed subcircuit's pins are on its posts' nodes.  this matters when nothing
    // else inside is on the node (pins joined only by wires), which would leave it without one
    CircuitElm *viewed = app->viewedSubcircuit();
    if (viewed != nullptr && static_cast<SubcircuitElm *>(viewed)->model) {
        const auto &extList = static_cast<SubcircuitElm *>(viewed)->model->extList;
        std::unordered_map<std::string, int> pins;
        for (int k = 0; k != (int) extList.size(); k++)
            pins[extList[k].name + ":" + std::to_string(extList[k].busZ)] = k;
        for (CircuitElm *ce : uiList) {
            if (!ce->isLabeledNodeElm())
                continue;
            for (int j = 0; j != ce->getBusWidth(); j++) {
                auto it = pins.find(static_cast<LabeledNodeElm *>(ce)->text + ":" + std::to_string(j));
                NodeMapEntry *nme = getFromPointMap(uiNodeMap, ce->getPost(j));
                if (it != pins.end() && nme != nullptr && !nme->node && it->second < (int) viewed->nodes.size() &&
                    viewed->getNode(it->second))
                    nme->node = viewed->getNode(it->second);
            }
        }
    }

    // assign nodes to wires and add their links to nodeList
    for (CircuitElm *ce : uiList) {
        if (!ce->isRemovableWire())
            continue;
        for (int j = 0; j != ce->getPostCount(); j++) {
            Point pt = ce->getPost(j);
            NodeMapEntry *nme = getFromPointMap(uiNodeMap, pt);
            if (nme != nullptr && nme->node) {
                NodeRef cn = nme->node;
                // set directly rather than with setNode(), so the wire's stale voltage (from when it
                // was last viewed) isn't pushed onto the node, which is shared with simulated elements
                if (j >= (int) ce->nodes.size())
                    ce->nodes.resize(j + 1);
                ce->nodes[j] = cn;
                cn->links.push_back({j, ce});
            } else if (!ce->isLabeledNodeElm()) {
                console("missing node for " + pt.toString());
            }
        }
    }
}

// generate info we need to calculate wire currents.  Most other elements calculate currents using
// the voltage on their terminal nodes.  But wires have the same voltage at both ends, so we need
// to use the neighbors' currents instead.  We used to treat wires as zero voltage sources to make
// this easier, but this is very inefficient, since it makes the matrix 2 rows bigger for each wire.
// We create a list of WireInfo objects instead to help us calculate the wire currents instead,
// so we make the matrix less complex, and we only calculate the wire currents when we need them
// (once per frame, not once per subiteration).  We need the WireInfos arranged in the correct order,
// each one containing a list of neighbors and which end to use (since one end may be ready before
// the other)
bool SimulationManager::isWireInfoResolved(CircuitElm *ce, int bit) {
    auto it = wireInfoResolved.find(ce);
    return it != wireInfoResolved.end() && it->second.count(bit) > 0;
}

void SimulationManager::setWireInfoResolved(CircuitElm *ce, int bit) {
    wireInfoResolved[ce].insert(bit);
}

namespace {

// buckets elements by location, so makePostDrawList() can find the elements a post lies on
// without checking every element in the circuit for every unconnected post
class ElmGrid {
public:
    static constexpr int CELL = 128;
    static constexpr int MAX_CELLS = 256;  // elements spanning more cells than this go in big

    explicit ElmGrid(const std::vector<CircuitElm *> &list) {
        for (CircuitElm *ce : list) {
            if (ce->isGraphicElm())
                continue;
            double x1, y1, x2, y2;
            if (ce->isRoutedWireElm()) {
                // its bounding box is only set when it's drawn, so use its path
                const std::vector<Point> &rp = static_cast<RoutedWireElm *>(ce)->routePoints;
                if (rp.size() < 2)
                    continue;  // pointOnPath() is always false
                x1 = x2 = rp[0].x;
                y1 = y2 = rp[0].y;
                for (const Point &p : rp) {
                    x1 = std::min(x1, (double) p.x);
                    y1 = std::min(y1, (double) p.y);
                    x2 = std::max(x2, (double) p.x);
                    y2 = std::max(y2, (double) p.y);
                }
            } else {
                const Rectangle &b = ce->boundingBox;
                if (b.width < 0 || b.height < 0)
                    continue;  // contains() is always false
                x1 = b.x;
                y1 = b.y;
                x2 = b.x + b.width;
                y2 = b.y + b.height;
            }
            add(ce, x1, y1, x2, y2);
        }
    }

    // is this unconnected post on an element it doesn't belong to?
    bool isBadConnection(const Point &cn) const {
        auto it = cells.find(key((long long) std::floor(cn.x / (double) CELL), (long long) std::floor(cn.y / (double) CELL)));
        return (it != cells.end() && anyBad(it->second, cn)) || anyBad(big, cn);
    }

private:
    std::unordered_map<long long, std::vector<CircuitElm *>> cells;
    std::vector<CircuitElm *> big;

    static long long key(long long cx, long long cy) { return (cx << 32) ^ (cy & 0xffffffffLL); }

    void add(CircuitElm *ce, double x1, double y1, double x2, double y2) {
        long long cx1 = (long long) std::floor(x1 / CELL), cx2 = (long long) std::floor(x2 / CELL);
        long long cy1 = (long long) std::floor(y1 / CELL), cy2 = (long long) std::floor(y2 / CELL);
        if (!((cx2 - cx1 + 1) * (cy2 - cy1 + 1) <= MAX_CELLS)) {
            big.push_back(ce);
            return;
        }
        for (long long cx = cx1; cx <= cx2; cx++)
            for (long long cy = cy1; cy <= cy2; cy++)
                cells[key(cx, cy)].push_back(ce);
    }

    static bool anyBad(const std::vector<CircuitElm *> &list, const Point &cn) {
        for (CircuitElm *ce : list) {
            // routed wire: check path directly instead of bounding box (which is too big)
            if (ce->isRoutedWireElm()) {
                if (static_cast<RoutedWireElm *>(ce)->pointOnPath(cn))
                    return true;
                continue;
            }
            // does this post intersect elm's bounding box?
            if (!ce->boundingBox.contains(cn.x, cn.y))
                continue;
            // does this post belong to the elm?
            int pc = ce->getPostCount();
            int k;
            for (k = 0; k != pc; k++) {
                Point p = ce->getPost(k);
                if (p.x == cn.x && p.y == cn.y)
                    break;
            }
            if (k == pc)
                return true;
        }
        return false;
    }
};

}  // namespace

static bool startsWith(const std::string &s, const char *prefix) {
    return s.rfind(prefix, 0) == 0;
}

// whether the current into post n of ce (a neighbor of a wire segment) is known yet: for a wire,
// once its segment is resolved; for an element with internal wire segments at that post, once
// those are
bool SimulationManager::isNeighborCurrentKnown(CircuitElm *ce, int n) {
    if (ce->isRemovableWire())
        return isWireInfoResolved(ce, n % ce->getBusWidth());
    if (const std::vector<int> *deps = ce->getPostWireSegmentDeps(n))
        for (int b : *deps)
            if (!isWireInfoResolved(ce, b))
                return false;
    return true;
}

bool SimulationManager::calcWireInfo(CircuitElm *viewed) {
    int moved = 0;
    wireInfoResolved.clear();

    // each node's links, grouped by the location of the post they're for (filled as needed)
    std::unordered_map<CircuitNode *, std::unordered_map<std::string, std::vector<const CircuitNodeLink *>>> linksByPos;

    // build label endpoint map: label string -> list of WireSegments sharing that label
    std::unordered_map<std::string, std::vector<WireSegment *>> labelMap;
    for (auto &ws : wireInfoList) {
        if (ws->endpoint1 && startsWith(*ws->endpoint1, "label:"))
            labelMap[*ws->endpoint1].push_back(ws.get());
    }

    // when viewing a subcircuit, the labels for its external pins carry current in from outside.
    // we know it (it's the current into the subcircuit's post), so they can be resolved from their
    // label end like other labels, adding that current to their peers'
    std::unordered_map<std::string, int> extLabels;
    std::unordered_set<std::string> extLabelKeys;
    if (viewed != nullptr && static_cast<SubcircuitElm *>(viewed)->model) {
        const auto &extList = static_cast<SubcircuitElm *>(viewed)->model->extList;
        for (int k = 0; k != (int) extList.size(); k++) {
            const ExtListEntry &ext = extList[k];
            std::string key = ext.busWidth > 1 ? "label:" + ext.name + ":" + std::to_string(ext.busZ)
                                               : "label:" + ext.name;
            extLabels[key] = k;
            extLabelKeys.insert(key);
        }
    }

    for (int i = 0; i != (int) wireInfoList.size(); i++) {
        WireSegment *ws = wireInfoList[i].get();
        CircuitElm *wire = ws->wire;
        NodeRef cn1 = wire->getNode(ws->bit);
        if (!cn1) {
            // dangling labeled node not connected to anything inside composite -- no current
            ws->neighbors.clear();
            ws->labelNeighbors.clear();
            setWireInfoResolved(wire, ws->bit);
            continue;
        }

        std::vector<CircuitElm *> neighbors0;
        std::vector<CircuitElm *> neighbors1;
        std::vector<WireSegment *> labelNeighbors;
        // an element's internal wire segment (see CircuitElm::getInternalWireSegments()) can only be
        // resolved from its own end: the element takes current at the other end too
        bool isReady0 = true, isReady1 = wire->isRemovableWire() && !wire->isGroundElm();
        auto pinIt = ws->endpoint1 ? extLabels.find(*ws->endpoint1) : extLabels.end();
        ws->pinElm = pinIt != extLabels.end() ? viewed : nullptr;
        ws->pinPost = pinIt != extLabels.end() ? pinIt->second : 0;

        // position-based matching via cn.links.  (the links are grouped by location once per
        // node, since a node with many wire segments would otherwise have all its links scanned
        // for each of them)
        auto byPosIt = linksByPos.find(cn1.get());
        if (byPosIt == linksByPos.end()) {
            auto &byPos = linksByPos[cn1.get()];
            for (size_t j = 0; j != cn1->links.size(); j++) {
                const CircuitNodeLink &cnl = cn1->links[j];
                CircuitElm *ce = cnl.elm;
                if (!wireInfoElmSet.count(ce))
                    continue;
                if (cnl.num >= ce->getPostCount())
                    continue;
                byPos[pointKey(ce->getPost(cnl.num))].push_back(&cnl);
            }
            byPosIt = linksByPos.find(cn1.get());
        }
        const auto &byPos = byPosIt->second;
        const std::vector<const CircuitNodeLink *> *at0 = nullptr, *at1 = nullptr;
        {
            auto it = byPos.find(ws->endpoint0);
            if (it != byPos.end())
                at0 = &it->second;
        }
        if (ws->endpoint1 && ws->endpoint1 != ws->endpoint0 && !startsWith(*ws->endpoint1, "label:")) {
            auto it = byPos.find(*ws->endpoint1);
            if (it != byPos.end())
                at1 = &it->second;
        }
        if (at0)
            for (const CircuitNodeLink *cnl : *at0) {
                CircuitElm *ce = cnl->elm;
                if (ce == wire)
                    continue;
                neighbors0.push_back(ce);
                if (!isNeighborCurrentKnown(ce, cnl->num))
                    isReady0 = false;
            }
        if (at1)
            for (const CircuitNodeLink *cnl : *at1) {
                CircuitElm *ce = cnl->elm;
                if (ce == wire)
                    continue;
                neighbors1.push_back(ce);
                if (!isNeighborCurrentKnown(ce, cnl->num))
                    isReady1 = false;
            }

        // label-based matching: find other WireSegments sharing the same label endpoint
        if (ws->endpoint1 && startsWith(*ws->endpoint1, "label:")) {
            auto it = labelMap.find(*ws->endpoint1);
            if (it != labelMap.end()) {
                for (WireSegment *other : it->second) {
                    if (other == ws)
                        continue;
                    bool notReady = !isWireInfoResolved(other->wire, other->bit);
                    labelNeighbors.push_back(other);
                    if (notReady) isReady1 = false;
                }
            }
        }

        if (isReady0) {
            ws->neighbors = neighbors0;
            ws->post = 0;
            setWireInfoResolved(wire, ws->bit);
            moved = 0;
        } else if (isReady1 && (ws->endpoint1 || !wire->isGroundElm())) {
            ws->neighbors = neighbors1;
            ws->labelNeighbors = labelNeighbors;
            ws->post = 1;
            setWireInfoResolved(wire, ws->bit);
            moved = 0;
        } else {
            // move to the end of the list and try again later
            std::unique_ptr<WireSegment> p = std::move(wireInfoList[i]);
            wireInfoList.erase(wireInfoList.begin() + i);
            wireInfoList.push_back(std::move(p));
            i--;
            moved++;
            // every unresolved segment (those from i+1 on) has failed since the last one we
            // resolved, so we're stuck on a loop of wires.  the current circulating around a loop
            // of ideal wires is arbitrary (it doesn't affect the simulation, since the wires were
            // collapsed into one node), so choose zero: cut one segment of the loop by resolving
            // it with no neighbors, and carry on.
            if (moved >= (int) wireInfoList.size() - (i + 1)) {
                int cut = findWireLoopSegment(i + 1, extLabelKeys);
                std::unique_ptr<WireSegment> c = std::move(wireInfoList[cut]);
                wireInfoList.erase(wireInfoList.begin() + cut);
                ++i;
                wireInfoList.insert(wireInfoList.begin() + i, std::move(c));
                WireSegment *cs = wireInfoList[i].get();
                cs->neighbors.clear();
                cs->labelNeighbors.clear();
                cs->post = 0;
                setWireInfoResolved(cs->wire, cs->bit);
                moved = 0;
            }
        }
    }
    return true;
}

// find a segment, among the unresolved ones in wireInfoList from index start on, that lies on a
// loop, so calcWireInfo() can cut it.  cutting a segment that isn't on a loop (a wire between two
// loops, say) would break KCL in the displayed currents, so we treat the segments as edges of a
// graph and use union-find: the first edge joining two endpoints that are already connected closes
// a loop.  grounds all connect to one "ground" vertex, and labels for a viewed subcircuit's pins to
// one "outside" vertex, since the circuit outside connects them.  those go first, so the edge that
// closes a loop (and gets cut) is a wire if possible.
int SimulationManager::findWireLoopSegment(int start, const std::unordered_set<std::string> &extLabels) {
    std::unordered_map<std::string, std::string> parent;
    auto find = [&parent](const std::string &k) {
        std::string r = k;
        for (;;) {
            auto it = parent.find(r);
            if (it == parent.end() || it->second == r)
                break;
            r = it->second;
        }
        parent[k] = r;
        return r;
    };
    auto far = [&extLabels](const WireSegment *ws) -> std::optional<std::string> {
        if (ws->wire->isGroundElm())
            return std::string("ground");
        if (ws->endpoint1 && extLabels.count(*ws->endpoint1))
            return std::string("outside");
        return ws->endpoint1;
    };
    auto special = [&](int k) {
        std::optional<std::string> f = far(wireInfoList[k].get());
        return f && (*f == "ground" || *f == "outside");
    };
    std::vector<int> order;
    for (int k = start; k < (int) wireInfoList.size(); k++)
        if (special(k))
            order.push_back(k);
    for (int k = start; k < (int) wireInfoList.size(); k++)
        if (!special(k))
            order.push_back(k);
    for (int k : order) {
        const WireSegment *ws = wireInfoList[k].get();
        std::optional<std::string> e1 = far(ws);
        if (!e1)
            continue;
        std::string r0 = find(ws->endpoint0), r1 = find(*e1);
        if (r0 == r1)
            return k;
        parent[r0] = r1;
    }
    // shouldn't happen: everything stuck should be on, or waiting on, a loop
    console("calcWireInfo: stuck with no wire loop found");
    return start;
}

// find or allocate ground node
void SimulationManager::setGroundNode(bool subcircuit) {
    bool gotGround = false;
    bool gotRail = false;
    bool gotTwoTerminalSource = false;
    CircuitElm *volt = nullptr;
    CircuitElm *battery = nullptr;

    // allocate ground node
    NodeRef cn = std::make_shared<CircuitNode>();
    cn->index = 0;
    nodeList.push_back(cn);
    CircuitNode::ground = cn;

    // look for voltage or ground element
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        if (ce->isGroundElm()) {
            gotGround = true;

            // set ground node
            NodeMapEntry *nme = getFromPointMap(nodeMap, ce->getPost(0));
            if (nme != nullptr)
                nme->node = CircuitNode::ground;
            break;
        }
        if (ce->isRailElm())
            gotRail = true;
        else if (ce->isVoltageElm() || ce->isBatteryElm())
            gotTwoTerminalSource = true;
        if (volt == nullptr && ce->isVoltageElm())
            volt = ce;
        if (battery == nullptr && ce->isBatteryElm())
            battery = ce;
    }

    // warn if there are both one-terminal (rail) and two-terminal voltage sources but
    // no ground, since the two-terminal sources will float relative to the rails
    if (!subcircuit)
        app->railsWithoutGround = !gotGround && gotRail && gotTwoTerminalSource;

    // if no ground, and no rails, then the voltage elm's first terminal is ground;
    // if there's no plain voltage elm, fall back to a battery's negative terminal
    // (but not for subcircuits)
    if (!subcircuit && !gotGround && (volt != nullptr || battery != nullptr) && !gotRail) {
        Point pt = (volt != nullptr ? volt : battery)->getPost(0);

        // update node map
        NodeMapEntry *cln = getFromPointMap(nodeMap, pt);
        if (cln != nullptr)
            cln->node = CircuitNode::ground;
        else
            nodeMap[pt] = std::make_shared<NodeMapEntry>(CircuitNode::ground);
    }
}

// make list of nodes
void SimulationManager::makeNodeList() {
    int vscount = 0;

    // call preStamp() on all elements first so CompositeElm can build
    // its internal node list based on final child element state
    for (int i = 0; i != (int) elmList.size(); i++)
        getElm(i)->preStamp();

    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        int inodes = ce->getInternalNodeCount();
        int ivs = ce->getVoltageSourceCount();
        int posts = ce->getPostCount();

        // allocate a node for each post and match posts to nodes
        for (int j = 0; j != posts; j++) {
            Point pt = ce->getPost(j);
            NodeMapEntry *cln = getFromPointMap(nodeMap, pt);

            // is this node not in map yet?  or is the node number unallocated?
            // (we don't allocate nodes before this because changing the allocation order
            // of nodes changes circuit behavior and breaks backward compatibility;
            // the code below to connect unconnected nodes may connect a different node to ground)
            if (cln == nullptr || !cln->node) {
                NodeRef cn2 = std::make_shared<CircuitNode>();
                cn2->index = (int) nodeList.size();
                cn2->links.push_back({j, ce});
                ce->setNode(j, cn2);
                if (cln != nullptr)
                    cln->node = cn2;
                else
                    nodeMap[pt] = std::make_shared<NodeMapEntry>(cn2);
                nodeList.push_back(cn2);
            } else {
                NodeRef cn2 = cln->node;
                cn2->links.push_back({j, ce});
                ce->setNode(j, cn2);
                // if it's the ground node, make sure calculateCurrent() gets called for
                // this element, since it's never in m.nodeList (ground has no matrix row)
                // and so setNodeVoltages() will never call it for this link otherwise
                if (cn2 == CircuitNode::ground)
                    ce->calculateCurrent();
            }
        }
        for (int j = 0; j != inodes; j++) {
            NodeRef cn2 = std::make_shared<CircuitNode>();
            cn2->index = (int) nodeList.size();
            cn2->internal = true;
            cn2->links.push_back({j + posts, ce});
            ce->setNode(j + posts, cn2);
            nodeList.push_back(cn2);
        }

        // also count voltage sources so we can allocate array
        vscount += ivs;
    }

    // second pass for nodes referenced by name (v(label)/i(meter) in an expression).  this
    // has to come after the loop above, because it's LabeledNodeElm.setNode() and the
    // meters' own posts that give us something to resolve a name to, and the target may
    // belong to an element we hadn't processed yet.  it has to come before
    // findUnconnectedNodes() and calculateClosures(), since the whole point is to get the
    // referenced node into the same matrix as the element referencing it.
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        int refs = ce->getRefNodeCount();
        if (refs == 0)
            continue;
        ce->resolveExprRefs(elmList);
        int base = ce->getPostCount() + ce->getInternalNodeCount();
        for (int j = 0; j != refs; j++) {
            const NodeRef &cn2 = ce->getNode(base + j);
            if (!cn2 || cn2 == CircuitNode::ground)
                continue;  // unresolved, or referenced against ground; nothing to link
            cn2->links.push_back({base + j, ce});
        }
    }

    voltageSources.clear();
    voltageSources.resize(vscount);
}

// recursively add child elements to elmList and make node links
void SimulationManager::addChildElms(std::vector<CircuitElm *> &list) {
    for (CircuitElm *ce : list) {
        std::vector<CircuitElm *> *childList = ce->getChildElmList();
        if (childList != nullptr) {
            // this child is itself a composite; add its children instead
            addChildElms(*childList);
            continue;
        }
        elmList.push_back(ce);
        int nodeCount = ce->getNodeCount();
        for (int i = 0; i != nodeCount; i++) {
            const NodeRef &cn = ce->getNode(i);
            cn->links.push_back({i, ce});
            // the composite's internal nodes are this child's posts, so they must be
            // non-internal for findUnconnectedNodes() to check them.  but leave the
            // child's own internal nodes alone, or they all get reported as unconnected
            if (i < ce->getPostCount())
                cn->internal = false;
        }
    }
}

void SimulationManager::findUnconnectedNodes() {
    int totalNodes = (int) nodeList.size();

    // determine nodes that are not connected indirectly to ground.
    // all nodes must be connected to ground somehow, or else we
    // will get a matrix error.
    std::vector<bool> closure(totalNodes, false);
    unconnectedNodes.clear();
    nodesWithGroundConnection.clear();
    closure[0] = true;

    // one pass over elements: seed closure with implicit ground connections
    // and build nodesWithGroundConnection (one entry per element, no duplicates)
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        bool hasGround = false;
        for (int j = 0; j < ce->getPostCount(); j++) {
            if (ce->hasGroundConnection(j)) {
                hasGround = true;
                closure[ce->getNode(j)->index] = true;
            }
        }
        if (hasGround)
            nodesWithGroundConnection.push_back(ce);
    }

    // BFS via cn.links: propagate closure through element connections.
    // when the queue drains, scan for an unconnected node and seed it so its
    // whole component is absorbed before we flag the next one.
    std::vector<int> queue;
    for (int i = 0; i < totalNodes; i++)
        if (closure[i]) queue.push_back(i);
    size_t qHead = 0;
    int scanFrom = 1;
    for (;;) {
        if (qHead < queue.size()) {
            int n = queue[qHead++];
            CircuitNode *cn = getCircuitNode(n);
            for (size_t j = 0; j != cn->links.size(); j++) {
                const CircuitNodeLink &cnl = cn->links[j];
                CircuitElm *ce = cnl.elm;
                int post1 = cnl.num;
                // a node an element only refers to by name (v(label)/i(label)) is not a
                // galvanic connection, so we must not flood ground through it
                if (ce->isRefNode(post1))
                    continue;
                for (int k = 0; k != ce->getPostCount(); k++) {
                    if (k == post1)
                        continue;
                    int kn = ce->getNode(k)->index;
                    if (!closure[kn] && ce->getConnection(post1, k)) {
                        closure[kn] = true;
                        queue.push_back(kn);
                    }
                }
            }
        } else {
            // queue drained; find next unconnected non-internal node
            bool found = false;
            for (; scanFrom < totalNodes; scanFrom++) {
                if (!closure[scanFrom] && !getCircuitNode(scanFrom)->internal) {
                    unconnectedNodes.push_back(scanFrom);
                    closure[scanFrom] = true;
                    queue.push_back(scanFrom++);
                    found = true;
                    break;
                }
            }
            if (!found)
                break;
        }
    }
    if (!unconnectedNodes.empty()) {
        std::string s = "unconnected nodes:";
        for (int n : unconnectedNodes)
            s += " " + std::to_string(n);
        console(s);
    }
}

void SimulationManager::calculateClosures() {
    int totalNodes = (int) nodeList.size();
    std::vector<int> closureIndex(totalNodes, -1);
    closureIndex[0] = -2;  // mark ground as handled

    int closureCount = 0;
    for (int i = 1; i != totalNodes; i++) {
        if (closureIndex[i] >= 0)
            continue;

        // flood-fill from node i
        std::vector<int> stack;
        stack.push_back(i);
        closureIndex[i] = closureCount;

        while (!stack.empty()) {
            int n = stack.back();
            stack.pop_back();
            CircuitNode *cn = getCircuitNode(n);
            for (size_t j = 0; j != cn->links.size(); j++) {
                const CircuitNodeLink &cnl = cn->links[j];
                CircuitElm *ce = cnl.elm;
                int post1 = cnl.num;
                for (int k = 0; k != ce->getNodeCount(); k++) {
                    if (k == post1)
                        continue;
                    if (!ce->getMatrixConnection(post1, k))
                        continue;
                    int kn = ce->getNode(k)->index;
                    if (kn == 0)
                        continue;  // don't flood through ground
                    if (closureIndex[kn] < 0) {
                        closureIndex[kn] = closureCount;
                        stack.push_back(kn);
                    }
                }
            }
        }
        closureCount++;
    }

    // create CircuitMatrix objects, one per closure
    if (closureCount == 0)
        closureCount = 1;
    matrices.clear();
    for (int i = 0; i != closureCount; i++)
        matrices.push_back(std::make_unique<CircuitMatrix>());
    matricesValid = true;

    // count nodes per closure and assign row numbers
    for (int i = 1; i != totalNodes; i++) {
        int ci = closureIndex[i];
        if (ci < 0)
            continue;
        CircuitNode *cn = getCircuitNode(i);
        CircuitMatrix *m = matrices[ci].get();
        m->nodeCount++;
        cn->row = m->nodeCount;  // 1-based
        cn->matrix = m;
        m->nodeList.push_back(cn);
    }

    // list the elements that setNodeVoltages() needs to call calculateCurrent() for
    for (auto &m : matrices) {
        std::unordered_set<CircuitElm *> seen;
        for (CircuitNode *cn : m->nodeList)
            for (const CircuitNodeLink &cnl : cn->links)
                if (cnl.elm->hasCalculateCurrent() && seen.insert(cnl.elm).second)
                    m->currentElms.push_back(cnl.elm);
    }

    // ground node: row=0, no matrix
    CircuitNode::ground->row = 0;
    CircuitNode::ground->matrix = nullptr;
}

// take list of unconnected nodes, which we identified earlier, and connect them to ground
// with a big resistor.  otherwise we will get matrix errors.  The resistor has to be big,
// otherwise circuits like 555 Square Wave will break
void SimulationManager::connectUnconnectedNodes() {
    for (int n : unconnectedNodes)
        stampResistor(CircuitNode::ground, nodeList[n], 1e8);
}

bool SimulationManager::validateCircuit() {
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        if (!ce->validate())
            return false;
    }
    return true;
}

// analyze the circuit when something changes, so it can be simulated.
// Most of this has been moved to preStampCircuit() so it can be avoided if the simulation is stopped.
void SimulationManager::analyzeCircuit() {
    app->setStopElm(nullptr, std::nullopt);
    elmList = app->elmList;
    if (elmList.empty()) {
        app->postDrawList.clear();
        app->badConnectionList.clear();
        app->railsWithoutGround = false;
        return;
    }
    detectBusWidths();
    if (app->uiElmList != &app->elmList)
        detectBusWidthsForList(*app->uiElmList);
    makePostDrawList();

    needsStamp = true;
}

// do the rest of the pre-stamp circuit analysis
bool SimulationManager::preStampCircuit(bool subcircuit) {
    nodeList.clear();
    elmList = app->elmList;
    calculateWireClosure();
    setGroundNode(subcircuit);

    // allocate nodes and voltage sources
    makeNodeList();

    // if UI is showing composite internals, run wire closure on UI list to assign
    // nodes to display-only wires and build wireInfoList for current display
    outerWireInfoList.clear();
    CircuitElm *viewed = nullptr;
    if (app->uiElmList != &app->elmList) {
        viewed = app->viewedSubcircuit();
        if (!calcWireInfo(nullptr))
            return false;
        outerWireInfoList = std::move(wireInfoList);
        wireInfoList.clear();
        detectBusWidthsForList(*app->uiElmList);
        calculateWireClosureForList(*app->uiElmList, true);
        assignUiWireNodes();
    }

    if (!calcWireInfo(viewed))
        return false;

    nodeMap.clear();  // done with this
    uiNodeMap.clear();

    // add composite child elements to elmList and make node links
    elmList = app->elmList;
    for (CircuitElm *elm : app->elmList) {
        std::vector<CircuitElm *> *list = elm->getChildElmList();
        if (list != nullptr)
            addChildElms(*list);
    }

    int vscount = 0;
    circuitNonLinear = false;

    // determine if circuit is nonlinear.  also set voltage sources
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        if (ce->nonLinear())
            circuitNonLinear = true;
        int ivs = ce->getVoltageSourceCount();
        for (int j = 0; j != ivs; j++) {
            auto vs = std::make_unique<VoltageSource>();
            vs->index = vscount;
            vs->elm = ce;
            if (vscount >= (int) voltageSources.size())
                voltageSources.resize(vscount + 1);
            voltageSources[vscount] = std::move(vs);
            ce->setVoltageSource(j, voltageSources[vscount].get());
            vscount++;
        }
    }
    voltageSourceCount = vscount;

    // show resistance in voltage sources if there's only one.
    // can't use voltageSourceCount here since that counts internal voltage sources, like the one in GroundElm
    bool gotVoltageSource = false;
    app->showResistanceInVoltageSources = true;
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        if (ce->isVoltageElm()) {
            if (gotVoltageSource)
                app->showResistanceInVoltageSources = false;
            else
                gotVoltageSource = true;
        }
    }

    findUnconnectedNodes();
    calculateClosures();

    if (!validateCircuit())
        return false;

    // assign voltage sources to matrices
    std::vector<int> vsPerMatrix(matrices.size(), 0);
    for (int i = 0; i != voltageSourceCount; i++) {
        VoltageSource *vs = voltageSources[i].get();
        vs->assignMatrix();
        // both ends on ground (e.g. a controlled source with its outputs shorted to
        // ground), so there's no matrix to put it in
        if (vs->matrix == nullptr) {
            stop("Voltage source/wire loop with no resistance!", vs->elm);
            return false;
        }
    }
    // assign VS row numbers (after node rows)
    for (int i = 0; i != voltageSourceCount; i++) {
        VoltageSource *vs = voltageSources[i].get();
        CircuitMatrix *m = vs->matrix;
        int mi = 0;
        for (int j = 0; j != (int) matrices.size(); j++)
            if (matrices[j].get() == m) { mi = j; break; }
        vsPerMatrix[mi]++;
        vs->row = m->nodeCount + vsPerMatrix[mi];  // 1-based, after node rows
        m->voltageSourceList.push_back(vs);
    }
    // set matrix sizes
    for (size_t i = 0; i != matrices.size(); i++)
        matrices[i]->size = matrices[i]->nodeCount + vsPerMatrix[i];

    nodesWithGroundConnectionCount = (int) nodesWithGroundConnection.size();
    // only need this for validation
    nodesWithGroundConnection.clear();

    timeStep = maxTimeStep;
    needsStamp = true;

    app->callAnalyzeHook();
    return true;
}

// do pre-stamping and then stamp circuit
void SimulationManager::preStampAndStampCircuit() {
    int i;

    // preStampCircuit returns false if there's an error.  It can return false if we have capacitor loops
    // but we just need to try again in that case.  Try again 10 times to avoid infinite loop.
    for (i = 0; i != 10; i++)
        if (preStampCircuit(false) || app->stopMessage)
            break;
    if (app->stopMessage)
        return;
    if (i == 10) {
        stop("failed to stamp circuit", nullptr);
        return;
    }

    stampCircuit();
}

// stamp the matrix, meaning populate the matrix as required to simulate the circuit (for all linear elements, at least).
// this gets called after something changes in the circuit, and also when auto-adjusting timestep
void SimulationManager::stampCircuit() {
    // initialize per-matrix arrays
    for (auto &mp : matrices) {
        CircuitMatrix &m = *mp;
        int sz = m.size;
        m.clear();
        m.rightSide.assign(sz, 0.0);
        m.origRightSide.assign(sz, 0.0);
        m.permute.assign(sz, 0);
        m.nodeVoltages.assign(m.nodeCount, 0.0);
        if ((int) m.lastNodeVoltages.size() != m.nodeCount)
            m.lastNodeVoltages.assign(m.nodeCount, 0.0);
        m.nonLinear = false;
    }

    // find the matrices that nonlinear elements could stamp in doStep().  The others are only
    // factored once, below
    if (circuitNonLinear) {
        for (CircuitElm *ce : elmList) {
            if (!ce->nonLinear())
                continue;
            for (const NodeRef &cn : ce->nodes)
                if (cn && cn->matrix != nullptr)
                    cn->matrix->nonLinear = true;
        }
        for (int i = 0; i != voltageSourceCount; i++) {
            VoltageSource *vs = voltageSources[i].get();
            if (vs->elm->nonLinear())
                vs->matrix->nonLinear = true;
        }
    }

    connectUnconnectedNodes();

    // stamp linear circuit elements
    for (int i = 0; i != (int) elmList.size(); i++) {
        CircuitElm *ce = getElm(i);
        ce->setParentList(elmList);
        ce->stamp();
    }

    // check if we called stop()
    if (!matricesValid)
        return;

    // save original matrices for restoring during nonlinear iterations
    for (auto &mp : matrices)
        mp->saveOriginal();
    // if a matrix is linear, we can do the lu_factor here instead of
    // needing to do it every frame
    for (auto &mp : matrices) {
        CircuitMatrix &m = *mp;
        if (!m.nonLinear) {
            if (!lu_factor(m.matrix, m.size, m.permute, m)) {
                stop("Singular matrix!", nullptr);
                return;
            }
            m.frozen = true;
        }
    }

    // make lists of the elements we need to call while running, so we can skip the rest
    clearStepLists();
    app->scopeElmArr.clear();
    for (CircuitElm *ce : elmList) {
        if (ce->hasStartIteration())
            startIterationElms.push_back(ce);
        if (ce->hasDoStep())
            doStepElms.push_back(ce);
        if (ce->hasStepFinished())
            stepFinishedElms.push_back(ce);
        if (ce->isScopeElm())
            app->scopeElmArr.push_back(ce);
    }

    // the lists that referred to removed elements have been rebuilt, so they can be freed
    app->processFreeList();

    needsStamp = false;
}

void SimulationManager::clearStepLists() {
    startIterationElms.clear();
    doStepElms.clear();
    stepFinishedElms.clear();
    unconvergedElm = nullptr;
}

// make list of posts we need to draw.  posts shared by 2 elements should be hidden, all
// others should be drawn.  We can't use the node list for this purpose anymore because wires
// have the same node number at both ends.
void SimulationManager::makePostDrawList() {
    struct PostCount { Point pt; int count; };
    // keep insertion order, like a JS Map
    std::vector<PostCount> posts;
    std::unordered_map<std::string, size_t> postIndex;
    std::vector<CircuitElm *> &drawList = *app->uiElmList;
    for (CircuitElm *ce : drawList) {
        int n = ce->getPostCount();
        for (int j = 0; j != n; j++) {
            Point pt = ce->getPost(j);
            std::string key = pointKey(pt);
            auto it = postIndex.find(key);
            if (it == postIndex.end()) {
                postIndex[key] = posts.size();
                posts.push_back({pt, 1});
            } else {
                posts[it->second].count++;
            }
        }
    }

    app->postDrawList.clear();
    app->badConnectionList.clear();
    std::unique_ptr<ElmGrid> badGrid;
    for (const PostCount &entry : posts) {
        if (entry.count != 2)
            app->postDrawList.push_back(entry.pt);

        // look for bad connections, posts not connected to other elements which intersect
        // other elements' bounding boxes
        if (entry.count == 1) {
            const Point &cn = entry.pt;
            if (!badGrid)
                badGrid = std::make_unique<ElmGrid>(drawList);
            if (badGrid->isBadConnection(cn))
                app->badConnectionList.push_back(cn);
        }
    }
    for (const Point &p : busMismatchList)
        app->badConnectionList.push_back(p);

    // build mapping from elements to connected routed wires.  First index the posts of the
    // other elements by location (x, y only, so all posts of a bus pin share one entry),
    // recording each element once per location with the first of its posts there.  (a bus
    // pin has busWidth posts at the same location; record only one connection per
    // routed-wire post, or dragging moves it busWidth times)
    routedWireMap.clear();
    struct ElmPost {
        CircuitElm *elm;
        int post;
    };
    std::unique_ptr<std::unordered_map<long long, std::vector<ElmPost>>> postElms;
    auto locKey = [](const Point &p) { return ((long long) p.x << 32) ^ (unsigned int) p.y; };
    for (CircuitElm *rw : drawList) {
        if (!rw->isRoutedWireElm())
            continue;
        if (!postElms) {
            postElms = std::make_unique<std::unordered_map<long long, std::vector<ElmPost>>>();
            for (CircuitElm *other : drawList) {
                if (other->isRoutedWireElm())
                    continue;
                int otherPosts = other->getPostCount();
                for (int op = 0; op < otherPosts; op++) {
                    std::vector<ElmPost> &list = (*postElms)[locKey(other->getPost(op))];
                    if (!list.empty() && list.back().elm == other)
                        continue;
                    list.push_back({other, op});
                }
            }
        }
        int rwPosts = rw->getPostCount();
        for (int rp = 0; rp < rwPosts; rp++) {
            auto it = postElms->find(locKey(rw->getPost(rp)));
            if (it == postElms->end())
                continue;
            for (const ElmPost &ep : it->second)
                routedWireMap[ep.elm].push_back({rw, rp, ep.post});
        }
    }
}

void SimulationManager::stop(const std::string &s, CircuitElm *ce) {
    app->setStopElm(ce, Locale::LS(s));
    matricesValid = false;
    app->setSimRunning(false);
    app->analyzeFlag = false;
}

void SimulationManager::stampVCVS(const NodeRef &n1, const NodeRef &n2, double coef, VoltageSource *vs) {
    stampMatrixNV(vs, n1, coef);
    stampMatrixNV(vs, n2, -coef);
}

void SimulationManager::stampVoltageSource(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs, double v) {
    if (vs == nullptr)
        return;
    stampMatrixNV(vs, n1, -1);
    stampMatrixNV(vs, n2, 1);
    stampRightSideVS(vs, v);
    stampMatrixVN(n1, vs, 1);
    stampMatrixVN(n2, vs, -1);
}

void SimulationManager::stampVoltageSource(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs) {
    if (vs == nullptr)
        return;
    stampMatrixNV(vs, n1, -1);
    stampMatrixNV(vs, n2, 1);
    stampMatrixVN(n1, vs, 1);
    stampMatrixVN(n2, vs, -1);
}

void SimulationManager::stampVoltageSourceVS(VoltageSource *vs, double v) {
    stampVoltageSource(vs->n1, vs->n2, vs, v);
}

void SimulationManager::updateVoltageSource(const NodeRef &, const NodeRef &, VoltageSource *vs, double v) {
    if (vs == nullptr)
        return;
    stampRightSideVS(vs, v);
}

void SimulationManager::stampResistor(const NodeRef &n1, const NodeRef &n2, double r) {
    double r0 = 1 / r;
    if (std::isnan(r0) || std::isinf(r0)) {
        console("bad resistance " + jsNumberToString(r) + " " + jsNumberToString(r0));
        return;
    }
    stampMatrix(n1, n1, r0);
    stampMatrix(n2, n2, r0);
    stampMatrix(n1, n2, -r0);
    stampMatrix(n2, n1, -r0);
}

void SimulationManager::stampConductance(const NodeRef &n1, const NodeRef &n2, double r0) {
    stampMatrix(n1, n1, r0);
    stampMatrix(n2, n2, r0);
    stampMatrix(n1, n2, -r0);
    stampMatrix(n2, n1, -r0);
}

void SimulationManager::stampVCCurrentSource(const NodeRef &cn1, const NodeRef &cn2,
                                             const NodeRef &vn1, const NodeRef &vn2, double g) {
    stampMatrix(cn1, vn1, g);
    stampMatrix(cn2, vn2, g);
    stampMatrix(cn1, vn2, -g);
    stampMatrix(cn2, vn1, -g);
}

void SimulationManager::stampCurrentSource(const NodeRef &n1, const NodeRef &n2, double i) {
    stampRightSide(n1, -i);
    stampRightSide(n2, i);
}

void SimulationManager::stampCCCS(const NodeRef &n1, const NodeRef &n2, VoltageSource *vs, double gain) {
    stampMatrixVN(n1, vs, gain);
    stampMatrixVN(n2, vs, -gain);
}

void SimulationManager::stampMatrix(const NodeRef &i, const NodeRef &j, double x) {
    if (!std::isfinite(x))
        console("stampMatrix: non-finite value");
    if (i->row > 0 && j->row > 0) {
        if (i->matrix != j->matrix)
            console("stampMatrix cross-matrix! node " + std::to_string(i->index) + " vs node " + std::to_string(j->index));
        CircuitMatrix *m = (i != CircuitNode::ground) ? i->matrix : j->matrix;
        m->stamp(i->row - 1, j->row - 1, x);
    }
}

void SimulationManager::stampMatrixNV(VoltageSource *i, const NodeRef &j, double x) {
    if (!std::isfinite(x))
        console("stampMatrixNV: non-finite value");
    if (j->row > 0) {
        if (i->matrix != j->matrix)
            console("stampMatrix cross-matrix! vs row " + std::to_string(i->row) + " vs node " + std::to_string(j->index));
        i->matrix->stamp(i->row - 1, j->row - 1, x);
    }
}

void SimulationManager::stampMatrixVN(const NodeRef &i, VoltageSource *j, double x) {
    if (!std::isfinite(x))
        console("stampMatrixVN: non-finite value");
    if (i->row > 0) {
        if (i->matrix != j->matrix)
            console("stampMatrix cross-matrix! node " + std::to_string(i->index) + " vs vs row " + std::to_string(j->row));
        j->matrix->stamp(i->row - 1, j->row - 1, x);
    }
}

void SimulationManager::stampMatrixVV(VoltageSource *i, VoltageSource *j, double x) {
    if (!std::isfinite(x))
        console("stampMatrixVV: non-finite value");
    if (i->matrix != j->matrix)
        console("stampMatrix cross-matrix! vs row " + std::to_string(i->row) + " vs vs row " + std::to_string(j->row));
    i->matrix->stamp(i->row - 1, j->row - 1, x);
}

void SimulationManager::stampRightSide(const NodeRef &n, double x) {
    if (n->row > 0)
        n->matrix->rightSide[n->row - 1] += x;
}

void SimulationManager::stampRightSideVS(VoltageSource *vs, double x) {
    vs->matrix->rightSide[vs->row - 1] += x;
}

double SimulationManager::getSpeedBarStepRate() {
    return std::trunc(160 * app->getIterCount());
}

double SimulationManager::getStepRate() {
    double rate = getSpeedBarStepRate();
    for (AudioOutputElm *ce : getAudioOutputs())
        if (ce->isLive())
            return std::min(rate, 1 / maxTimeStep);
    return rate;
}

std::vector<AudioOutputElm *> SimulationManager::getAudioOutputs() {
    std::vector<AudioOutputElm *> list;
    for (CircuitElm *ce : stepFinishedElms)
        if (ce->isAudioOutputElm())
            list.push_back(static_cast<AudioOutputElm *>(ce));
    return list;
}

void SimulationManager::runCircuit(bool didAnalyze) {
    if (!matricesValid || elmList.empty()) {
        matricesValid = false;
        return;
    }
    bool debugprint = app->dumpMatrix;
    app->dumpMatrix = false;
    double steprate = getStepRate();
    double tm = app->currentTimeMillis();
    if (lastIterTime == 0) {
        lastIterTime = tm;
        return;
    }

    // time from the start of the last run to the start of this one, which is how much we need to
    // simulate now.  (If it were from the end of the last run, it would be about 0 when that run
    // took longer than a frame, so we'd do nothing and wait for the next one)
    double startTime = tm;
    double elapsed = startTime - lastIterTime;

    // while testing, run a fixed number of steps (a batch), so the results don't depend on
    // the clock
    TestHooks *hooks = testHooks;
    int fixedSteps = hooks ? hooks->fixedStepsPerFrame() : 0;

    // Check if we don't need to run simulation (for very slow simulation speeds).
    // If the circuit changed, do at least one iteration to make sure everything is consistent.
    if (fixedSteps == 0 && 1000 >= steprate * elapsed && !didAnalyze)
        return;

    // wire currents are only needed once per frame, to draw them, except for those plotted in a scope
    std::vector<WireSegment *> plottedWires = findWireSegmentsFor(app->getCurrentPlotElms());

    long timeStepCountAtFrameStart = timeStepCount;

    // keep track of iterations completed without convergence issues
    int goodIterations = 100;

    double frameTimeLimit = std::trunc(1000.0 / app->minFrameRate);

    if (CircuitNode::ground->v != 0)
        stop("ground node at nonzero voltage", nullptr);

    for (;;) {
        if (goodIterations >= 3 && timeStep < maxTimeStep) {
            // things are going well, double the time step
            timeStep = std::min(timeStep * 2, maxTimeStep);
            console("timestep up = " + jsNumberToString(timeStep) + " at " + jsNumberToString(t));
            stampCircuit();
            goodIterations = 0;
        }
        if (hooks) {
            // land exactly on the next switch event or the end of the test
            double ts = hooks->clampTimeStep(t, timeStep);
            if (ts != timeStep) {
                timeStep = ts;
                stampCircuit();
            }
        }

        for (CircuitElm *ce : startIterationElms)
            ce->startIteration();
        app->steps++;
        int subiterCount = (adjustTimeStep && timeStep / 2 > minTimeStep) ? 100 : 5000;
        int subiter;
        for (subiter = 0; subiter != subiterCount; subiter++) {
            converged = true;
            subIterations = subiter;
            stabilityChecks.clear();
            for (auto &mp : matrices) {
                CircuitMatrix &m = *mp;
                for (int i = 0; i != m.size; i++)
                    m.rightSide[i] = m.origRightSide[i];
                if (m.nonLinear)
                    m.restore();
            }
            for (CircuitElm *ce : doStepElms) {
                try {
                    ce->doStep();
                } catch (FrozenMatrixError &) {
                    // an element that does this needs to return true from nonLinear()
                    stop("Linear element changed the matrix in doStep()", ce);
                    return;
                }
            }
            if (app->stopMessage)
                return;
            bool printit = debugprint;
            debugprint = false;
            for (size_t mi = 0; mi != matrices.size(); mi++) {
                CircuitMatrix &m = *matrices[mi];
                if (m.size < 8) {
                    for (int j = 0; j != m.size; j++) {
                        for (int i = 0; i != m.size; i++) {
                            double x = m.matrix[i][j];
                            if (std::isnan(x) || std::isinf(x)) {
                                stop("nan/infinite matrix!", nullptr);
                                console("matrix " + std::to_string(mi) + " [" + std::to_string(i) + "][" +
                                        std::to_string(j) + "] is " + jsNumberToString(x));
                                return;
                            }
                        }
                    }
                }
                if (printit) {
                    console("matrix " + std::to_string(mi) + ":");
                    for (int j = 0; j != m.size; j++) {
                        std::string x;
                        for (int i = 0; i != m.size; i++)
                            x += jsNumberToString(m.matrix[j][i]) + ",";
                        console(x);
                    }
                }
                if (converged && subiter > 0)
                    continue;
                if (m.nonLinear) {
                    if (!lu_factor(m.matrix, m.size, m.permute, m)) {
                        stop("Singular matrix!", nullptr);
                        return;
                    }
                }
                lu_solve(m.matrix, m.size, m.permute, m.rightSide, m);
                applySolvedRightSide(m);
            }
            if (printit)
                console("done");
            if (!circuitNonLinear)
                break;
            if (converged && subiter > 0) {
                // we didn't solve anything this time
                if (!leaveUnstablePoint())
                    break;
            } else if (allConverged(subiter)) {
                // count the iteration we didn't need to do
                subiter++;
                break;
            }
        }
        if (subiter == subiterCount) {
            // convergence failed
            goodIterations = 0;
            if (adjustTimeStep) {
                timeStep /= 2;
                console("timestep down to " + jsNumberToString(timeStep) + " at " + jsNumberToString(t));
            }
            if (timeStep < minTimeStep || !adjustTimeStep) {
                console("convergence failed after " + std::to_string(subiter) + " iterations");
                stop("Convergence failed!", nullptr);
                break;
            }
            // we reduced the timestep.  reset circuit state to the way it was at start of iteration
            for (auto &mp : matrices)
                setNodeVoltages(*mp, mp->lastNodeVoltages);
            stampCircuit();
            continue;
        }
        if (timeStep < maxTimeStep)
            console("converged after " + std::to_string(subiter) + " iterations, timeStep = " + jsNumberToString(timeStep));
        if (subiter < 3)
            goodIterations++;
        else
            goodIterations = 0;
        t += timeStep;
        timeStepAccum += timeStep;
        if (timeStepAccum >= maxTimeStep) {
            timeStepAccum -= maxTimeStep;
            timeStepCount++;
        }
        // (a stop() here abandons the rest of the time step, as the exception it throws in the
        // TS version does)
        for (CircuitElm *ce : stepFinishedElms) {
            ce->stepFinished();
            if (app->stopMessage)
                return;
        }
        for (WireSegment *ws : plottedWires)
            calcWireCurrent(*ws);
        app->onTimeStep();
        if (app->stopMessage)
            return;
        stepsSinceReset++;
        bool testBreak = hooks != nullptr && hooks->checkTime();
        // save last node voltages so we can restart the next iteration if necessary
        for (auto &mp : matrices) {
            CircuitMatrix &m = *mp;
            for (int i = 0; i != m.nodeCount; i++)
                m.lastNodeVoltages[i] = m.nodeVoltages[i];
        }

        tm = app->currentTimeMillis();

        // Check whether enough time has elapsed to perform an *additional* iteration after
        // those we have already completed.  But limit total computation time to 50ms (20fps) by default
        if (testBreak)
            break;
        if (fixedSteps > 0) {
            if (stepsSinceReset % fixedSteps == 0)
                break;
        } else if ((timeStepCount - timeStepCountAtFrameStart) * 1000 >= steprate * elapsed ||
                   (tm - app->lastFrameTime > frameTimeLimit))
            break;
        if (!app->simRunning)
            break;
    }
    lastIterTime = startTime;
    calcWireCurrents();
}

bool SimulationManager::allConverged(int subiter) {
    // what this would be in the next iteration's doStep()
    subIterations = subiter + 1;
    // start with the one that wasn't converged last time, since it may never be
    if (unconvergedElm != nullptr && !unconvergedElm->isConverged())
        return false;
    unconvergedElm = nullptr;
    for (CircuitElm *ce : doStepElms) {
        if (!ce->isConverged()) {
            unconvergedElm = ce;
            return false;
        }
    }
    return true;
}

// we've converged; see if that was to an equilibrium that a real circuit would move away from.
// If so, get one op-amp to leave it and return true, to keep iterating
bool SimulationManager::leaveUnstablePoint() {
    std::vector<CircuitMatrix *> factored;
    for (OpAmpElm *ce : stabilityChecks) {
        VoltageSource *vs = ce->voltSource;
        CircuitMatrix *m = vs->matrix;
        // the last iteration stamped the matrix but didn't factor it, since it had converged.
        // (the next one starts again from origMatrix, so it's ok to overwrite it)
        if (std::find(factored.begin(), factored.end(), m) == factored.end()) {
            if (!lu_factor(m->matrix, m->size, m->permute, *m))
                return false;
            factored.push_back(m);
        }
        // how much does the output move if we add a small voltage to it?
        std::vector<double> b(m->size, 0.0);
        b[vs->row - 1] = 1;
        lu_solve(m->matrix, m->size, m->permute, b, *m);
        if (ce->checkStability(b[ce->nodes[2]->row - 1]))
            return true;
    }
    return false;
}

// set node voltages given right side found by solving one matrix
void SimulationManager::applySolvedRightSide(CircuitMatrix &m) {
    for (int j = 0; j != m.size; j++) {
        double res = m.rightSide[j];
        if (std::isnan(res)) {
            converged = false;
            break;
        }
        if (j < m.nodeCount)
            m.nodeVoltages[j] = res;
    }
    // set currents for voltage sources in this matrix
    for (VoltageSource *vs : m.voltageSourceList) {
        double res = m.rightSide[vs->row - 1];
        if (!std::isnan(res))
            vs->elm->setCurrent(vs, res);
    }
    setNodeVoltages(m, m.nodeVoltages);
}

// set node voltages in each element given an array of node voltages for one matrix
void SimulationManager::setNodeVoltages(CircuitMatrix &m, const std::vector<double> &nv) {
    for (CircuitNode *cn : m.nodeList)
        cn->v = nv[cn->row - 1];
    for (CircuitElm *ce : m.currentElms)
        ce->calculateCurrent();
}

// we removed wires from the matrix to speed things up.  in order to display wire currents,
// we need to calculate them now.
void SimulationManager::calcWireCurrents() {
    calcWireCurrentsForList(outerWireInfoList);
    calcWireCurrentsForList(wireInfoList);
}

std::vector<WireSegment *> SimulationManager::findWireSegmentsFor(const std::unordered_set<CircuitElm *> &elms) {
    std::vector<WireSegment *> result;
    if (elms.empty())
        return result;
    std::vector<WireSegment *> all;
    for (auto *list : {&outerWireInfoList, &wireInfoList})
        for (auto &ws : *list)
            all.push_back(ws.get());
    std::unordered_map<CircuitElm *, std::vector<WireSegment *>> byElm;
    for (WireSegment *ws : all)
        byElm[ws->wire].push_back(ws);
    std::unordered_set<WireSegment *> needed;
    std::vector<WireSegment *> todo;
    auto need = [&](WireSegment *ws) {
        if (needed.insert(ws).second)
            todo.push_back(ws);
    };
    auto needElm = [&](CircuitElm *ce) {
        auto it = byElm.find(ce);
        if (it != byElm.end())
            for (WireSegment *ws : it->second)
                need(ws);
    };
    for (CircuitElm *ce : elms)
        needElm(ce);
    while (!todo.empty()) {
        WireSegment *ws = todo.back();
        todo.pop_back();
        for (CircuitElm *ce : ws->neighbors)
            needElm(ce);
        if (ws->post != 0) {
            for (WireSegment *ln : ws->labelNeighbors)
                need(ln);
            needElm(ws->pinElm);
        }
    }
    for (WireSegment *ws : all)
        if (needed.count(ws))
            result.push_back(ws);
    return result;
}

void SimulationManager::calcWireCurrentsForList(std::vector<std::unique_ptr<WireSegment>> &list) {
    for (auto &ws : list)
        calcWireCurrent(*ws);
}

void SimulationManager::calcWireCurrent(WireSegment &ws) {
    double cur = 0;

    if (ws.post == 0) {
        // resolve from endpoint0 (position-based neighbors)
        Point p = ws.wire->getPost(ws.bit);
        for (CircuitElm *ce : ws.neighbors)
            cur += ce->getCurrentIntoNode(ce->getNodeAtPoint(p));
    } else {
        if (ws.endpoint1 && startsWith(*ws.endpoint1, "label:")) {
            // label neighbors: use their already-computed current
            for (WireSegment *ln : ws.labelNeighbors)
                cur += ln->current;
            // a pin of the viewed subcircuit: plus the current coming in from outside
            if (ws.pinElm != nullptr)
                cur -= ws.pinElm->getCurrentIntoNode(ws.pinPost);
        } else {
            // position-based neighbors at endpoint1
            Point p = *ws.wire->getConnectedPost(ws.bit);
            for (CircuitElm *ce : ws.neighbors)
                cur += ce->getCurrentIntoNode(ce->getNodeAtPoint(p));
        }
    }
    // get correct current polarity
    if (ws.post != 0)
        cur = -cur;
    ws.wire->setWireCurrent(ws.bit, cur);
    ws.current = cur;
}

void SimulationManager::invertMatrix(std::vector<std::vector<double>> &a, int n) {
    std::vector<int> ipvt(n);
    lu_factor_dense(a, n, ipvt);
    std::vector<double> b(n, 0.0);
    std::vector<std::vector<double>> inva(n, std::vector<double>(n, 0.0));

    // solve for each column of identity matrix
    for (int i = 0; i != n; i++) {
        for (int j = 0; j != n; j++)
            b[j] = 0;
        b[i] = 1;
        lu_solve_dense(a, n, ipvt, b);
        for (int j = 0; j != n; j++)
            inva[j][i] = b[j];
    }

    // return in original matrix
    for (int i = 0; i != n; i++)
        for (int j = 0; j != n; j++)
            a[i][j] = inva[i][j];
}

void SimulationManager::chooseSolver(CircuitMatrix &cm) {
    int type = theSim != nullptr ? theSim->solverType : SOLVER_DENSE;
    if (type == SOLVER_SPARSE)
        cm.useSparse = true;
    else if (type == SOLVER_DENSE)
        cm.useSparse = false;
    else  // SOLVER_AUTO
        cm.useSparse = cm.size >= SPARSE_MIN_SIZE;
    cm.solverChosen = true;
}

// Dispatching lu_factor: uses the sparse or dense solver, as chosen for this matrix
bool SimulationManager::lu_factor(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt, CircuitMatrix &cm) {
    if (!cm.solverChosen)
        chooseSolver(cm);
    if (cm.useSparse) {
        if (!cm.sparseLU) cm.sparseLU = std::make_unique<SparseLU>();
        return cm.sparseLU->setA(cm.toSparse(), cm.getColumnOrder());
    }
    return lu_factor_dense(a, n, ipvt);
}

// factors a matrix into upper and lower triangular matrices by
// gaussian elimination.  On entry, a[0..n-1][0..n-1] is the
// matrix to be factored.  ipvt[] returns an integer vector of pivot
// indices, used in the lu_solve() routine.
bool SimulationManager::lu_factor_dense(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt) {
    // check for a possible singular matrix by scanning for rows that
    // are all zeroes
    for (int i = 0; i != n; i++) {
        bool row_all_zeros = true;
        for (int j = 0; j != n; j++) {
            if (a[i][j] != 0) {
                row_all_zeros = false;
                break;
            }
        }
        // if all zeros, it's a singular matrix
        if (row_all_zeros)
            return false;
    }

    // use Crout's method, column by column with partial pivoting.
    // (L has the implicit unit diagonal, so strictly this is a Doolittle decomposition)
    for (int j = 0; j != n; j++) {

        // calculate upper triangular elements for this column
        for (int i = 0; i != j; i++) {
            double q = a[i][j];
            for (int k = 0; k != i; k++)
                q -= a[i][k] * a[k][j];
            a[i][j] = q;
        }

        // calculate lower triangular elements for this column
        double largest = 0;
        int largestRow = -1;
        for (int i = j; i != n; i++) {
            double q = a[i][j];
            for (int k = 0; k != j; k++)
                q -= a[i][k] * a[k][j];
            a[i][j] = q;
            double x = std::abs(q);
            if (x >= largest) {
                largest = x;
                largestRow = i;
            }
        }

        // pivoting
        if (j != largestRow) {
            if (largestRow == -1) {
                console("largestRow == -1");
                return false;
            }
            std::swap(a[largestRow], a[j]);
        }

        // keep track of row interchanges
        ipvt[j] = largestRow;

        // check for zeroes; if we find one, it's a singular matrix.
        // we used to avoid them, but that caused weird bugs.  For example,
        // two inverters with outputs connected together should be flagged
        // as a singular matrix, but it was allowed (with weird currents)
        if (a[j][j] == 0.0) {
            console("didn't avoid zero");
            return false;
        }

        if (j != n - 1) {
            double mult = 1.0 / a[j][j];
            for (int i = j + 1; i != n; i++)
                a[i][j] *= mult;
        }
    }
    return true;
}

// Dispatching lu_solve: uses whichever solver lu_factor used
void SimulationManager::lu_solve(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt,
                                 std::vector<double> &b, CircuitMatrix &cm) {
    if (cm.useSparse && cm.sparseLU) {
        cm.sparseLU->solve(b, b);
        return;
    }
    lu_solve_dense(a, n, ipvt, b);
}

// Solves the set of n linear equations using a LU factorization
// previously performed by lu_factor.  On input, b[0..n-1] is the right
// hand side of the equations, and on output, contains the solution.
void SimulationManager::lu_solve_dense(std::vector<std::vector<double>> &a, int n, std::vector<int> &ipvt,
                                       std::vector<double> &b) {
    int i;

    // find first nonzero b element
    for (i = 0; i != n; i++) {
        int row = ipvt[i];

        double swap = b[row];
        b[row] = b[i];
        b[i] = swap;
        if (swap != 0)
            break;
    }

    int bi = i++;
    for (; i < n; i++) {
        int row = ipvt[i];
        double tot = b[row];

        b[row] = b[i];
        // forward substitution using the lower triangular matrix
        for (int j = bi; j < i; j++)
            tot -= a[i][j] * b[j];
        b[i] = tot;
    }
    for (i = n - 1; i >= 0; i--) {
        double tot = b[i];

        // back-substitution using the upper triangular matrix
        for (int j = i + 1; j != n; j++)
            tot -= a[i][j] * b[j];
        b[i] = tot / a[i][i];
    }
}

double SimulationManager::getLabeledNodeVoltage(const std::string &name) {
    for (CircuitElm *ce : elmList)
        if (ce->isLabeledNodeElm() && static_cast<LabeledNodeElm *>(ce)->getName() == name)
            return ce->nodes[0]->v;
    return 0;
}
