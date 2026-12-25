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

#include "IGBTElm.h"

#include "../core/CircuitXMLDeserializer.h"
#include "../core/CircuitXMLSerializer.h"
#include "../core/Graphics.h"
#include "../core/JsNumber.h"
#include "../core/WireRouter.h"
#include "DiodeElm.h"
#include "MosfetElm.h"
#include "TransistorElm.h"

// inside, 1 = gate, 2 = collector, 3 = emitter, 4 = PNP base
static const char *modelString = "NMosfetElm 1 3 4\rPTransistorElm 4 3 2";
static const char *diodeModelString = "\rDiodeElm 3 2";
static const std::vector<int> modelExternalNodes = {1, 2, 3};

IGBTElm::IGBTElm(int xx, int yy) : CompositeElm(xx, yy) {
    noDiagonal = true;
    setup();
}

IGBTElm::IGBTElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &) : CompositeElm(xa, ya, xb, yb, f) {
    noDiagonal = true;
    setup();
}

IGBTElm::~IGBTElm() = default;

// create the elements inside
void IGBTElm::setup() {
    loadComposite(nullptr, std::string(modelString) + (hasDiode() ? diodeModelString : ""), modelExternalNodes);
    mosfet = static_cast<MosfetElm *>(compElmList[0]);
    pnp = static_cast<TransistorElm *>(compElmList[1]);
    diode = hasDiode() ? static_cast<DiodeElm *>(compElmList[2]) : nullptr;
    // new elements use the last model the user picked, so change that
    mosfet->modelName = "default-nodiode";
    mosfet->setup();
    pnp->modelName = "default";
    pnp->setup();
    if (diode != nullptr) {
        diode->modelName = "default";
        diode->setup();
    }
    mosfetModel = std::make_unique<MosfetModel>(*mosfet->model);
    pnpModel = std::make_unique<TransistorModel>(*pnp->model);
    setParameters();
}

// give the elements inside models with our parameters
void IGBTElm::setParameters() {
    mosfetModel->name = "igbt-mosfet";
    mosfetModel->threshold = mosfet->vt = threshold;
    mosfetModel->beta = mosfet->beta = beta;
    mosfetModel->capGS = capGE;
    mosfetModel->capGD = capGC;
    mosfet->model = mosfetModel.get();

    pnpModel->name = "igbt-pnp";
    // with the base open, the charge TF*Ic is used up by the base current, Ic/beta
    pnpModel->transitTimeF = tailTime / pnpGain;
    pnp->model = pnpModel.get();
    pnp->chargeValid = false;
    pnp->beta = pnpGain;
}

void IGBTElm::reset() {
    CompositeElm::reset();
    curcount_c = curcount_e = curcount_g = curcount_d = 0;
}

void IGBTElm::dumpXml(XmlElement *doc, XmlElement *elem) {
    CompositeElm::dumpXml(doc, elem);
    CircuitXMLSerializer::dumpAttr(elem, "vt", threshold);
    CircuitXMLSerializer::dumpAttr(elem, "be", beta);
    CircuitXMLSerializer::dumpAttr(elem, "pb", pnpGain);
    if (tailTime != 0)
        CircuitXMLSerializer::dumpAttr(elem, "tt", tailTime);
    if (capGE != 0)
        CircuitXMLSerializer::dumpAttr(elem, "cge", capGE);
    if (capGC != 0)
        CircuitXMLSerializer::dumpAttr(elem, "cgc", capGC);
}

void IGBTElm::undumpXml(CircuitXMLDeserializer &xml) {
    // create the diode, if there is one, before the state of the elements inside is loaded.
    // (if we're in a subcircuit whose state is being restored, there are no flags, and no change)
    const int f = xml.parseIntAttr("f", flags);
    if (((f ^ flags) & FLAG_DIODE) != 0) {
        flags = f;
        setup();
    }
    CompositeElm::undumpXml(xml);
    threshold = xml.parseDoubleAttr("vt", threshold);
    beta = xml.parseDoubleAttr("be", beta);
    pnpGain = xml.parseDoubleAttr("pb", pnpGain);
    tailTime = xml.parseDoubleAttr("tt", tailTime);
    capGE = xml.parseDoubleAttr("cge", capGE);
    capGC = xml.parseDoubleAttr("cgc", capGC);
    // loading the PNP's state also sets its model back to the default
    setParameters();
}

void IGBTElm::setPoints() {
    CompositeElm::setPoints();
    const int flip = hasFlag(FLAG_FLIP) ? -1 : 1;
    const double hs2 = hs * dsign * flip;
    coll = newPointArray(2);
    emit = newPointArray(2);
    interpPoint2(point1, point2, coll[0], emit[0], 1, hs2);
    interpPoint2(point1, point2, coll[1], emit[1], 1 - 13 / dn, 6 * dsign * flip);
    // bar that the collector and emitter leads touch
    rect = newPointArray(4);
    interpPoint2(point1, point2, rect[0], rect[1], 1 - 16 / dn, hs);
    interpPoint2(point1, point2, rect[2], rect[3], 1 - 13 / dn, hs);
    rectPoly = createPolygon(rect[0], rect[2], rect[3], rect[1]);
    arrowPoly = calcArrow(emit[1], emit[0], 8, 4);
    // gate lead, and ends of gate
    gate = newPointArray(3);
    gate[0] = interpPoint(point1, point2, 1 - 22 / dn);
    interpPoint2(point1, point2, gate[1], gate[2], 1 - 22 / dn, hs * 3 / 4);

    if (hasDiode()) {
        const int diodeHs = 6;
        const double f = 1 + hs / dn;
        diodeLeads = newPointArray(4);
        interpPoint2(point1, point2, diodeLeads[3], diodeLeads[0], f, hs2);
        interpPoint2(point1, point2, diodeLeads[2], diodeLeads[1], f, diodeHs / 2 * dsign * flip);
        std::vector<Point> pa = newPointArray(2);
        diodeCathode = newPointArray(2);
        interpPoint2(diodeLeads[1], diodeLeads[2], pa[0], pa[1], 0, diodeHs);
        interpPoint2(diodeLeads[1], diodeLeads[2], diodeCathode[0], diodeCathode[1], 1, diodeHs);
        diodePoly = createPolygon(pa[0], pa[1], diodeLeads[2]);
    }

    setPost(0, point1);
    setPost(1, coll[0]);
    setPost(2, emit[0]);
}

void IGBTElm::addRoutingObstacle(WireRouter &router) {
    router.addObstacle(std::vector<Point>{gate[1], gate[2], rect[0], rect[1], coll[0], emit[0]});
    if (hasDiode())
        router.addObstacle(std::vector<Point>{coll[0], emit[0], diodeLeads[0], diodeLeads[3]});
    router.addWire(point1.x, point1.y, gate[0].x, gate[0].y);
}

void IGBTElm::draw(Graphics &g) {
    setBbox(point1, point2, hs);
    const double diodeCurrent = diode != nullptr ? diode->getCurrent() : 0;

    // draw collector and emitter
    setVoltageColor(g, nodes[1]->v);
    drawThickLine(g, coll[0], coll[1]);
    setVoltageColor(g, nodes[2]->v);
    drawThickLine(g, emit[0], emit[1]);
    g.setColor(lightGrayColor);
    g.fillPolygon(arrowPoly);

    // draw gate
    setVoltageColor(g, nodes[0]->v);
    if (showPower())
        g.setColor(lightGrayColor);
    drawThickLine(g, point1, gate[0]);
    drawThickLine(g, gate[1], gate[2]);

    // draw bar
    setVoltageColor(g, nodes[2]->v);
    setPowerColor(g, true);
    g.fillPolygon(rectPoly);

    if (diode != nullptr) {
        setVoltageColor(g, nodes[2]->v);
        drawThickLine(g, emit[0], diodeLeads[0]);
        drawThickLine(g, diodeLeads[0], diodeLeads[1]);
        setPowerColor(g, true);
        g.fillPolygon(diodePoly);
        setVoltageColor(g, nodes[1]->v);
        drawThickLine(g, diodeCathode[0], diodeCathode[1]);
        drawThickLine(g, diodeLeads[2], diodeLeads[3]);
        drawThickLine(g, diodeLeads[3], coll[0]);
        adjustBbox(diodeLeads[0], diodeLeads[3]);
    }

    // draw dots
    curcount_g = updateDotCount(-getCurrentIntoNode(0), curcount_g);
    curcount_c = updateDotCount(-getCurrentIntoNode(1) + diodeCurrent, curcount_c);
    curcount_e = updateDotCount(getCurrentIntoNode(2) + diodeCurrent, curcount_e);
    curcount_d = updateDotCount(diodeCurrent, curcount_d);
    if (!isCreating()) {
        drawDots(g, point1, gate[0], curcount_g);
        drawDots(g, coll[0], coll[1], curcount_c);
        drawDots(g, emit[1], emit[0], curcount_e);
        if (diode != nullptr) {
            drawDots(g, emit[0], diodeLeads[0], curcount_d);
            drawDots(g, diodeLeads[0], diodeLeads[3], curcount_d);
            drawDots(g, diodeLeads[3], coll[0], curcount_d);
        }
    }

    if ((needsHighlight() || isCreating()) && dy == 0) {
        g.setColor(whiteColor);
        const int ds = sign(dx);
        const int extra = hasDiode() ? hs * ds : 0;
        g.drawString("G", gate[0].x - 10 * ds, gate[0].y - 5);
        g.drawString("C", coll[0].x - 3 + 9 * ds + extra, coll[0].y + 4);
        g.drawString("E", emit[0].x - 3 + 9 * ds + extra, emit[0].y + 4);
    }
    drawPosts(g);
}

void IGBTElm::getInfo(std::vector<std::string> &arr) {
    arr[0] = "IGBT";
    arr[1] = "Vt = " + getVoltageText(threshold) + ", β = " + jsNumberToString(beta);
    arr[2] = "Ic = " + getCurrentText(getCurrent());
    arr[3] = "Ig = " + getCurrentText(-getCurrentIntoNode(0));
    arr[4] = "Vge = " + getVoltageText(nodes[0]->v - nodes[2]->v);
    arr[5] = "Vce = " + getVoltageText(getVoltageDiff());
    arr[6] = "P = " + getUnitText(getPower(), "W");
}

std::optional<EditInfo> IGBTElm::getEditInfo(int n) {
    if (n == 0)
        return EditInfo("Threshold Voltage", threshold);
    if (n == 1)
        return EditInfo(EditInfo::makeLink("mosfet-beta.html", "Beta"), beta).setPositive();
    if (n == 2)
        return EditInfo("PNP Beta", pnpGain).setDimensionless().setPositive();
    if (n == 3)
        return EditInfo("Tail Time Constant (s)", tailTime).setNonNegative();
    if (n == 4)
        return EditInfo("Gate-Emitter Capacitance (F)", capGE).setNonNegative();
    if (n == 5)
        return EditInfo("Gate-Collector Capacitance (F)", capGC).setNonNegative();
    if (n == 6)
        return EditInfo::createCheckbox("Antiparallel Diode", hasDiode());
    if (n == 7)
        return EditInfo::createCheckbox("Swap E/C", hasFlag(FLAG_FLIP));
    return std::nullopt;
}

void IGBTElm::setEditValue(int n, EditInfo &ei) {
    if (n == 0)
        threshold = ei.value;
    if (n == 1 && ei.value > 0)
        beta = ei.value;
    if (n == 2 && ei.value > 0)
        pnpGain = ei.value;
    if (n == 3 && ei.value >= 0)
        tailTime = ei.value;
    if (n == 4 && ei.value >= 0)
        capGE = ei.value;
    if (n == 5 && ei.value >= 0)
        capGC = ei.value;
    if (n == 6 && ei.checkbox->getState() != hasDiode()) {
        flags = ei.changeFlag(flags, FLAG_DIODE);
        setup();
    }
    if (n == 7)
        flags = ei.changeFlag(flags, FLAG_FLIP);
    setParameters();
    setPoints();
}

void IGBTElm::flipX(int c2, int count) {
    if (x == x2)
        flags ^= FLAG_FLIP;
    CompositeElm::flipX(c2, count);
}

void IGBTElm::flipY(int c2, int count) {
    if (y == y2)
        flags ^= FLAG_FLIP;
    CompositeElm::flipY(c2, count);
}

void IGBTElm::flipXY(int xmy, int count) {
    flags ^= FLAG_FLIP;
    CompositeElm::flipXY(xmy, count);
}
