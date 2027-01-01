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

#include "LiveAudio.h"
#include "SimApp.h"

#include <algorithm>

#include "Adjustable.h"

#include "CircuitElm.h"
#include "CircuitXMLSerializer.h"
#include "ModelRegistry.h"
#include "ScopeManager.h"
#include "SimulationManager.h"

SimApp::~SimApp() {
    deleteAllElms();
    processFreeList();
    for (Adjustable *adj : adjustables)
        delete adj;
    for (Adjustable *adj : retiredAdjustables)
        delete adj;
}

Adjustable *SimApp::findAdjustable(CircuitElm *elm, int item) {
    for (Adjustable *a : adjustables)
        if (a->elm == elm && a->editItem == item)
            return a;
    return nullptr;
}

void SimApp::deleteSliders(CircuitElm *elm) {
    for (int i = (int) adjustables.size() - 1; i >= 0; i--) {
        Adjustable *adj = adjustables[i];
        if (adj->elm == elm) {
            adj->deleteSlider(this);
            adjustables.erase(adjustables.begin() + i);
            // other adjustables may still share its slider, so keep it around like the
            // garbage-collected TS version does
            retiredAdjustables.push_back(adj);
        }
    }
}

bool SimApp::isSelection() const {
    for (CircuitElm *ce : *uiElmList)
        if (ce->isSelected())
            return true;
    return false;
}

void SimApp::updateModels() {
    for (CircuitElm *ce : elmList)
        ce->updateModels();
}

void SimApp::deleteAllElms() {
    // take the elements out of elmList first; deleteElm() notifies listeners that walk
    // elmList (e.g. ScopeManager::elementDeleted), which must not see freed elements
    std::vector<CircuitElm *> list;
    list.swap(elmList);
    for (CircuitElm *ce : list)
        addToFreeList(ce);
}

void SimApp::addToFreeList(CircuitElm *ce) {
    ce->deleteElm();
    freeList.push_back(ce);
}

void SimApp::processFreeList() {
    // freeing a composite can add more elements to the list, so repeat until none are left
    while (!freeList.empty()) {
        std::vector<CircuitElm *> list;
        list.swap(freeList);
        for (CircuitElm *ce : list)
            delete ce;
    }
}

void SimApp::resetAction() {
    SimulationManager *sim = SimulationManager::theSim;
    analyzeFlag = true;
    if (autoDCOnReset)
        dcAnalysisFlag = true;
    if (sim->t == 0)
        setSimRunning(true);
    sim->resetTime();
    for (CircuitElm *ce : elmList)
        ce->reset();
    sim->resetNodes();
    if (scopeManager != nullptr)
        scopeManager->resetGraphs();
    repaint();
}

std::string SimApp::dumpCircuit() {
    ModelRegistryBase::clearAllDumpedFlags();
    CircuitXMLSerializer xml(this, SimulationManager::theSim);
    return xml.dumpCircuit();
}

std::string SimApp::dumpCircuitForCompare() {
    ModelRegistryBase::clearAllDumpedFlags();
    CircuitXMLSerializer xml(this, SimulationManager::theSim);
    return xml.dumpCircuit(true);
}

void SimApp::onTimeStep() {
    if (scopeManager != nullptr)
        scopeManager->timeStep();
}

std::unique_ptr<LiveAudio> SimApp::startLiveAudio(int, double) {
    return nullptr;
}

std::unordered_set<CircuitElm *> SimApp::getCurrentPlotElms() {
    return scopeManager != nullptr ? scopeManager->getCurrentPlotElms() : std::unordered_set<CircuitElm *>();
}

void SimApp::elementDeleted(CircuitElm *ce) {
    scopePlotRoles.erase(ce);
    if (scopeManager != nullptr)
        scopeManager->elementDeleted(ce);
}

std::optional<Rectangle> SimApp::getCircuitBounds() {
    int minx = 30000, maxx = -30000, miny = 30000, maxy = -30000;
    for (CircuitElm *ce : *uiElmList) {
        if (!ce->isCenteredText()) {
            minx = std::min(ce->x, std::min(ce->x2, minx));
            maxx = std::max(ce->x, std::max(ce->x2, maxx));
        }
        miny = std::min(ce->y, std::min(ce->y2, miny));
        maxy = std::max(ce->y, std::max(ce->y2, maxy));
        // use boundingBox for elements like chips/subcircuits whose
        // visual extent exceeds their x/y coordinates
        const Rectangle &bb = ce->getBoundingBox();
        if (!ce->isCenteredText()) {
            minx = std::min((int) bb.x, minx);
            maxx = std::max((int) (bb.x + bb.width), maxx);
        }
        miny = std::min((int) bb.y, miny);
        maxy = std::max((int) (bb.y + bb.height), maxy);
    }
    if (minx > maxx)
        return std::nullopt;
    return Rectangle(minx, miny, maxx - minx, maxy - miny);
}
