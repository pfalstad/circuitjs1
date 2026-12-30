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

#include "UndoManager.h"
#include "CirSim.h"
#include "core/Adjustable.h"
#include "core/CircuitElm.h"
#include "core/CircuitXMLSerializer.h"
#include "core/ModelRegistry.h"
#include "core/Scope.h"
#include "core/XmlDoc.h"

UndoItem::UndoItem(CirSim *sim, std::string d)
    : dump(std::move(d)), key(makeKey(sim, dump)) {}

// Like the dump, but with only the state the user can edit, and without the scopes' auto
// scale.  Unlike the dump used to check for unsaved changes, it has switch and slider
// positions and the scopes, since undo restores those.
std::string UndoItem::makeKey(CirSim *sim, const std::string &dump) {
    ModelRegistryBase::clearAllDumpedFlags();
    XmlElement root("cir");
    for (CircuitElm *ce : sim->elmList) {
        // dumpXml() may add a model to the root first, so append the element afterwards
        auto elem = std::make_unique<XmlElement>(ce->getXmlDumpType());
        ce->dumpXml(&root, elem.get());
        ce->dumpUserState(&root, elem.get());
        root.appendChild(std::move(elem));
    }
    size_t elmCount = root.children.size();
    ScopeManager *sm = sim->scopeManager;
    for (int i = 0; i != sm->scopeCount; i++)
        sm->scopes[i]->dumpXml(&root);
    // auto scale changes by itself (a manual scale is in ms)
    for (size_t i = elmCount; i < root.children.size(); i++)
        for (auto &plot : root.children[i]->children)
            if (!plot->hasAttribute("ms"))
                plot->removeAttribute("sc");
    for (Adjustable *adj : sim->adjustables)
        adj->dumpXml(&root, sim);
    // the circuit's own settings are in the dump's root tag
    std::string settings = CirSim::withoutSliders(dump.substr(0, dump.find('>') + 1));
    return settings + "\n" + std::to_string(sim->hintType) + "\n" + std::to_string(sim->hintItem1) + "\n" +
        std::to_string(sim->hintItem2) + "\n" + CircuitXMLSerializer::prettyPrint(&root);
}

void UndoManager::pushUndo(bool largeChange) {
    redoStack.clear();
    std::string s = sim->dumpCircuit();
    // (moving a sidebar slider isn't an undoable change)
    if (!undoStack.empty() && CirSim::withoutSliders(s) == CirSim::withoutSliders(undoStack.back().dump)) {
        // (it's the next change that counts)
        undoStack.back().largeChange = largeChange;
        return;
    }
    undoStack.emplace_back(sim, std::move(s));
    undoStack.back().largeChange = largeChange;
    enableUndoRedo();
    sim->unsavedChanges = true;
}

void UndoManager::doUndo() {
    undoOrRedo(undoStack, redoStack);
}

void UndoManager::doRedo() {
    undoOrRedo(redoStack, undoStack);
}

// load the top state of the from stack, pushing the current state onto the other stack
void UndoManager::undoOrRedo(std::vector<UndoItem> &from, std::vector<UndoItem> &to) {
    UndoItem cur(sim, sim->dumpCircuit());
    // skip states that are the same as the current one except for simulation state like
    // capacitor voltages (edits push the state after the change too, and it's different by
    // now if the simulation is running), so undo doesn't appear to do nothing
    while (!from.empty() && from.back().key == cur.key)
        from.pop_back();
    if (!from.empty()) {
        UndoItem ui = std::move(from.back());
        from.pop_back();
        // it's the same change in the other direction
        cur.largeChange = ui.largeChange;
        to.push_back(std::move(cur));
        loadUndoItem(ui);
    }
    enableUndoRedo();
}

// (this leaves the zoom and pan alone, since changing them isn't an undoable change, unless
// the whole circuit was replaced; then it centers the circuit, like loading it does)
void UndoManager::loadUndoItem(const UndoItem &ui) {
    // undo restores local models' definitions but leaves global models alone (see
    // ModelRegistryBase::loadingUndoState())
    ModelRegistryBase::loadingUndoState() = true;
    try {
        sim->readCircuit(ui.dump, CircuitLoader::RC_KEEP_MODELS | (ui.largeChange ? 0 : CircuitLoader::RC_NO_CENTER));
    } catch (...) {
        ModelRegistryBase::loadingUndoState() = false;
        throw;
    }
    ModelRegistryBase::loadingUndoState() = false;
}

void UndoManager::enableUndoRedo() {
    sim->enableUndoRedo(!undoStack.empty(), !redoStack.empty());
}
