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

#include "BusSplitterElm.h"

#include "../core/CircuitXMLDeserializer.h"
#include "../core/CircuitXMLSerializer.h"
#include "../core/Graphics.h"
#include "../core/StringTokenizer.h"

#include <algorithm>
#include <cmath>

void BusSplitterElm::setupPins() {
    int totalBits = getTotalBits();
    sizeX = isCompact() ? 0 : 2;
    sizeY = bits;
    currents.assign(totalBits, 0);
    pins.assign(getPostCount(), Pin());
    // bus side: all pins at same position
    for (int i = 0; i != totalBits; i++) {
        pins[i] = Pin(this, 0, SIDE_W, "Bus");
        pins[i].busWidth = totalBits;
        pins[i].busZ = i;
    }
    // output side: the pins of each output are at the same position
    for (int i = 0; i != totalBits; i++) {
        int output = i / bitsPerOutput;
        // labeled with the bits it has, like 4-7
        int first = output * bitsPerOutput;
        std::string name = std::to_string(first);
        if (bitsPerOutput > 1)
            name += "-" + std::to_string(first + bitsPerOutput - 1);
        Pin &pin = pins[i + totalBits];
        pin = Pin(this, bits - 1 - output, SIDE_E, name);
        pin.busWidth = bitsPerOutput;
        pin.busZ = i % bitsPerOutput;
    }
}

void BusSplitterElm::getLineEnds(Point &p1, Point &p2) {
    Point a(rectPointsX[0], rectPointsY[0]);
    Point b(rectPointsX[2], rectPointsY[2]);
    // (the box is one cell long for each output, so this is a quarter of a cell)
    double f = .25 / bits;
    p1 = interpPoint(a, b, f);
    p2 = interpPoint(a, b, 1 - f);
}

Point BusSplitterElm::getLead(const Pin &p) {
    return isFlippedXY() ? Point(p.post.x, labelY) : Point(labelX, p.post.y);
}

void BusSplitterElm::setPoints() {
    ChipElm::setPoints();
    // there's no box to click on, so include the leads
    if (isCompact()) {
        Point a, b;
        getLineEnds(a, b);
        setBbox(a.x, a.y, b.x, b.y);
        for (const Pin &p : pins)
            if (p.busZ == 0)
                adjustBbox(p.post, getLead(p));
    }
}

double BusSplitterElm::getMouseDistance(int gx, int gy) {
    if (!isCompact())
        return ChipElm::getMouseDistance(gx, gy);
    Point a, b;
    getLineEnds(a, b);
    double dist = lineDistanceSq(a.x, a.y, b.x, b.y, gx, gy);
    for (const Pin &p : pins)
        if (p.busZ == 0) {
            Point lead = getLead(p);
            dist = std::min(dist, lineDistanceSq(p.post.x, p.post.y, lead.x, lead.y, gx, gy));
        }
    return dist;
}

void BusSplitterElm::draw(Graphics &g) {
    if (!isCompact()) {
        ChipElm::draw(g);
        return;
    }
    for (int i = 0; i != getPostCount(); i++) {
        Pin &p = pins[i];
        if (p.busZ > 0)
            continue;
        Point lead = getLead(p);
        setVoltageColor(g, nodes[i]->v);
        drawThickLine(g, p.post, lead, p.busWidth > 1 ? 5 : 3);
        p.curcount = updateDotCount(p.current, p.curcount);
        drawDots(g, lead, p.post, p.curcount);
    }
    g.setColor(needsHighlight() ? selectColor : lightGrayColor);
    Point a, b;
    getLineEnds(a, b);
    drawThickLine(g, a, b, 4);
    drawNumbers(g);
    drawPosts(g);
}

// number the outputs, next to where they meet the line
void BusSplitterElm::drawNumbers(Graphics &g) {
    g.save();
    g.setFont(Font("normal", 0, 10));
    g.setColor(whiteColor);
    g.setTextBaseline(Graphics::BASELINE_MIDDLE);
    for (int i = getTotalBits(); i != getPostCount(); i++) {
        const Pin &p = pins[i];
        if (p.busZ > 0)
            continue;
        Point lead = getLead(p);
        if (!isFlippedXY()) {
            // above the lead, going away from the line
            int sgn = sign(p.post.x - lead.x);
            g.setTextAlign(sgn > 0 ? Graphics::ALIGN_LEFT : Graphics::ALIGN_RIGHT);
            g.drawString(p.text, lead.x + 5 * sgn, lead.y - 8);
            continue;
        }
        // beside the lead, between the line and the post.  if there isn't room for that, only
        // label it when highlighted
        int sgn = sign(p.post.y - lead.y);
        bool fits = g.measureWidth(p.text) <= cspc2 - 8;
        if (!(fits && csize > 1) && !needsHighlight())
            continue;
        if (fits) {
            g.setTextAlign(Graphics::ALIGN_LEFT);
            g.drawString(p.text, lead.x + 5, lead.y + 7 * sgn);
        } else {
            // turn it to go along the leads
            g.save();
            g.translate(lead.x + 8, lead.y + 5 * sgn);
            g.rotate(-M_PI / 2);
            g.setTextAlign(sgn > 0 ? Graphics::ALIGN_RIGHT : Graphics::ALIGN_LEFT);
            g.drawString(p.text, 0, 0);
            g.restore();
        }
    }
    g.restore();
}

double BusSplitterElm::getCurrentIntoNode(int n) {
    int totalBits = getTotalBits();
    if (n < totalBits)
        return -currents[n];
    return currents[n - totalBits];
}

void BusSplitterElm::setWireCurrent(int bit, double c) {
    currents[bit] = c;
    // only the first pin of the bus, and of each output, gets drawn, so give it the total
    // current of all its bits
    int totalBits = getTotalBits();
    double total = 0;
    for (int i = 0; i < totalBits; i++)
        total += currents[i];
    pins[0].current = -total;

    int first = bit - bit % bitsPerOutput;
    double sum = 0;
    for (int i = 0; i < bitsPerOutput; i++)
        sum += currents[first + i];
    pins[totalBits + first].current = sum;
}

void BusSplitterElm::dumpXml(XmlElement *doc, XmlElement *elem) {
    ChipElm::dumpXml(doc, elem);
    if (bitsPerOutput != 1)
        CircuitXMLSerializer::dumpAttr(elem, "bpo", bitsPerOutput);
}

void BusSplitterElm::undumpXml(CircuitXMLDeserializer &xml) {
    // (before ChipElm::undumpXml(), which sets up the pins)
    bitsPerOutput = xml.parseIntAttr("bpo", bitsPerOutput);
    ChipElm::undumpXml(xml);
}

std::optional<EditInfo> BusSplitterElm::getChipEditInfo(int n) {
    if (n == 0)
        return EditInfo("# of Outputs", bits, 1, 1).setDimensionless().setStructural();
    if (n == 1)
        return EditInfo("# of Bits Per Output", bitsPerOutput, 1, 1).setDimensionless().setStructural();
    if (n == 2)
        return EditInfo::createCheckbox("Compact", isCompact()).setStructural();
    return std::nullopt;
}

void BusSplitterElm::setChipEditValue(int n, EditInfo &ei) {
    if (n == 2) {
        flags = ei.changeFlag(flags, FLAG_COMPACT);
        setupPins();
        setPoints();
    }
    if (n != 0 && n != 1)
        return;
    if (!(ei.value >= 1)) {
        ei.setError("must be >= 1");
        return;
    }
    if (n == 0)
        bits = (int) std::floor(ei.value);
    else
        bitsPerOutput = (int) std::floor(ei.value);
    setupPins();
    // (one node per post: the circuit analysis only gives this a node for each post
    // that's connected to something, so without this, the new posts wouldn't have
    // nodes, and showing the voltage of one, when the mouse is over it, would fail)
    allocNodes();
    setPoints();
}
