/*
    Copyright (C) Paul Falstad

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

#include "CircuitXMLSerializer.h"

#include "Adjustable.h"
#include "SubcircuitModel.h"

#include <stdexcept>
#include <iostream>
#include <set>
#include "CircuitXMLDeserializer.h"
#include "ElementFactory.h"

#include "CircuitElm.h"
#include "CustomLogicModel.h"
#include "MosfetModel.h"
#include "RelayModel.h"
#include "DiodeModel.h"
#include "JsNumber.h"
#include "Scope.h"
#include "ScopeManager.h"
#include "SimApp.h"
#include "SimulationManager.h"
#include "TransistorModel.h"
#include "XmlDoc.h"

void CircuitXMLSerializer::checkAttr(XmlElement *elem, const std::string &name) {
    if (elem->hasAttribute(name))
        throw std::runtime_error("naming conflict: " + name);
}

void CircuitXMLSerializer::dumpAttr(XmlElement *elem, const std::string &name, const std::string &value) {
    checkAttr(elem, name);
    // the TS version escapes strings here, before the serializer escapes them again;
    // parseStringAttr() undoes the extra layer, so keep doing it for compatibility
    std::string out;
    for (char c : value) {
        switch (c) {
        case '&': out += "&amp;"; break;
        case '"': out += "&quot;"; break;
        case '\'': out += "&apos;"; break;
        case '<': out += "&lt;"; break;
        default: out += c;
        }
    }
    elem->setAttribute(name, out);
}

void CircuitXMLSerializer::dumpAttr(XmlElement *elem, const std::string &name, double value) {
    checkAttr(elem, name);
    elem->setAttribute(name, jsNumberToString(value));
}

void CircuitXMLSerializer::dumpAttr(XmlElement *elem, const std::string &name, bool value) {
    checkAttr(elem, name);
    elem->setAttribute(name, value ? "true" : "false");
}

void CircuitXMLSerializer::prettyPrintNode(const XmlElement *node, int indent, std::string &sb) {
    std::string indentStr(indent * 2, ' ');

    // Print opening tag
    sb += indentStr + "<" + node->tagName;

    // Add attributes
    for (auto &a : node->attrs)
        sb += " " + a.first + "=\"" + escapeXml(a.second) + "\"";

    // trimmed text content
    std::string text = node->text;
    size_t b = text.find_first_not_of(" \t\r\n");
    text = (b == std::string::npos) ? "" : text.substr(b, text.find_last_not_of(" \t\r\n") - b + 1);

    if (node->children.empty() && node->text.empty()) {
        // Self-closing tag if no children
        sb += "/>\n";
        return;
    }
    sb += ">";
    // (the DOM version interleaves text and elements; circuit files never mix them)
    if (!text.empty())
        sb += escapeXml(text);
    bool hasElementChildren = false;
    for (auto &child : node->children) {
        if (!hasElementChildren)
            sb += "\n";
        hasElementChildren = true;
        prettyPrintNode(child.get(), indent + 1, sb);
    }
    // Closing tag -- indent if we had element children
    if (hasElementChildren)
        sb += indentStr;
    sb += "</" + node->tagName + ">\n";
}

std::string CircuitXMLSerializer::prettyPrint(const XmlElement *root) {
    std::string sb;
    prettyPrintNode(root, 0, sb);
    return sb;
}

bool CircuitXMLSerializer::comparing = false;

std::string CircuitXMLSerializer::dumpCircuit(bool cmp) {
    bool prev = comparing;
    comparing = cmp;
    try {
        std::string s = dumpCircuitInner();
        comparing = prev;
        return s;
    } catch (...) {
        comparing = prev;
        throw;
    }
}

std::string CircuitXMLSerializer::dumpCircuitInner() {
    ModelRegistryBase::clearAllDumpedFlags();

    XmlElement root("cir");
    const SimApp::Options &o = app->options;
    int f = o.dots ? 1 : 0;
    f |= o.smallGrid ? 2 : 0;
    f |= o.volts ? 0 : 4;
    f |= o.power ? 8 : 0;
    f |= o.showValues ? 0 : 16;
    // 32 = linear scale in afilter
    f |= sim->adjustTimeStep ? 64 : 0;
    f |= app->autoDCOnReset ? 128 : 0;
    dumpAttr(&root, "f", f);
    dumpAttr(&root, "ts", sim->maxTimeStep);
    if (!comparing) {
        dumpAttr(&root, "ic", app->getIterCount());
        dumpAttr(&root, "cb", app->currentBarValue);
        dumpAttr(&root, "pb", app->powerBarValue);
    }
    dumpAttr(&root, "vr", CircuitElm::voltageRange);
    dumpAttr(&root, "mts", sim->minTimeStep);
    if (sim->solverType != 0)
        dumpAttr(&root, "st", sim->solverType);

    for (CircuitElm *ce : app->elmList) {
        // dumpXml() may add a model to the root first, so append the element afterwards
        auto elem = std::make_unique<XmlElement>(ce->getXmlDumpType());
        ce->dumpXml(&root, elem.get());
        if (!comparing)
            ce->dumpXmlState(&root, elem.get());
        else
            removeSliderControlledAttrs(ce, elem.get(), &root);
        root.appendChild(std::move(elem));
    }
    if (app->scopeManager != nullptr && !comparing) {
        ScopeManager *sm = app->scopeManager;
        for (int i = 0; i != sm->scopeCount; i++)
            sm->scopes[i]->dumpXml(&root);
    }
    for (Adjustable *adj : app->adjustables)
        adj->dumpXml(&root, app);
    if (app->hintType != -1) {
        XmlElement *h = root.createChild("h");
        dumpAttr(h, "t", app->hintType);
        dumpAttr(h, "i1", app->hintItem1);
        dumpAttr(h, "i2", app->hintItem2);
    }
    return prettyPrint(&root);
}

// for a comparison dump: leave out the values that sliders (see Adjustable) control, so moving a
// slider doesn't count as a change.  we don't know which attributes an edit item is saved in, so
// find out by moving the value on a copy of the element and seeing which attributes change.  (if
// that fails, the attributes stay, and moving the slider counts.)  this can't tell a slider move
// from other edits, so typing a new value for something that has a slider (in the edit dialog,
// say) doesn't count as a change either.
void CircuitXMLSerializer::removeSliderControlledAttrs(CircuitElm *ce, XmlElement *elem, XmlElement *root) {
    std::vector<Adjustable *> adjs;
    for (Adjustable *a : app->adjustables)
        if (a->elm == ce)
            adjs.push_back(a);
    if (adjs.empty())
        return;
    std::unique_ptr<XmlElement> orig = elem->clone();
    std::set<std::string> remove;
    for (Adjustable *adj : adjs) {
        CircuitElm *copy = nullptr;
        try {
            const std::string *className = ElementFactory::xmlClassName(orig->tagName);
            copy = className != nullptr ? ElementFactory::constructElement(*className, 0, 0) : nullptr;
            if (copy != nullptr) {
                CircuitXMLDeserializer xml(app);
                xml.currentXmlElement = orig.get();
                xml.currentElm = copy;
                copy->undumpXml(xml);
                copy->allocNodes();
                copy->setPositionFromXml(orig.get());
                std::optional<EditInfo> ei = copy->getEditInfo(adj->editItem);
                if (ei && !ei->text) {
                    ei->value = (ei->value != adj->maxValue) ? adj->maxValue : adj->minValue;
                    if (ei->value == adj->maxValue && ei->value == adj->minValue)
                        ei->value = ei->value * 2 + 1;
                    ei->continuous = true;
                    copy->setEditValue(adj->editItem, *ei);
                    XmlElement moved(orig->tagName);
                    // (a scratch root, so a model the copy dumps doesn't land in the real one)
                    XmlElement scratch("cir");
                    copy->dumpXml(&scratch, &moved);
                    for (const auto &a : orig->attrs) {
                        const std::string *v = moved.getAttribute(a.first);
                        if (v == nullptr || *v != a.second)
                            remove.insert(a.first);
                    }
                    for (const auto &a : moved.attrs)
                        if (orig->getAttribute(a.first) == nullptr)
                            remove.insert(a.first);
                }
            }
        } catch (std::exception &e) {
            std::cerr << "can't find slider attribute: " << e.what() << "\n";
        }
        if (copy != nullptr) {
            try { copy->deleteElm(); } catch (...) {}
            delete copy;
        }
    }
    (void) root;
    for (const std::string &name : remove)
        elem->removeAttribute(name);
}
