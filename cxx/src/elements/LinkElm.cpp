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

#include "LinkElm.h"

#include <algorithm>
#include <cmath>
#include <regex>

#include "../core/CircuitXMLDeserializer.h"
#include "../core/CircuitXMLSerializer.h"
#include "../core/Graphics.h"
#include "../core/Locale.h"
#include "../core/SimApp.h"

// link text colour: light blue on the black canvas, darker blue on White Background
static const Color linkColor("#4a90e2");
static const Color linkColorPrint("#0645ad");
// order of the "Opens In" choices
static const int openChoices[] = {LinkElm::OPEN_NEW_TAB, LinkElm::OPEN_SAME_TAB, LinkElm::OPEN_LOAD_CIRCUIT};

void LinkElm::dumpXml(XmlElement *doc, XmlElement *elem) {
    CircuitElm::dumpXml(doc, elem);
    CircuitXMLSerializer::dumpAttr(elem, "te", text);
    CircuitXMLSerializer::dumpAttr(elem, "url", url);
    CircuitXMLSerializer::dumpAttr(elem, "same", opens);
    CircuitXMLSerializer::dumpAttr(elem, "sty", textStyle ? 1 : 0);
    CircuitXMLSerializer::dumpAttr(elem, "si", size);
}

void LinkElm::undumpXml(CircuitXMLDeserializer &xml) {
    CircuitElm::undumpXml(xml);
    text = xml.parseStringAttr("te", text).value_or(text);
    url = xml.parseStringAttr("url", url).value_or(url);
    opens = xml.parseIntAttr("same", 0);
    if (std::find(std::begin(openChoices), std::end(openChoices), opens) == std::end(openChoices))
        opens = OPEN_NEW_TAB;
    textStyle = xml.parseIntAttr("sty", 0) != 0;
    size = xml.parseIntAttr("si", size);
}

void LinkElm::drag(int xx, int yy) {
    x = xx;
    y = yy;
    x2 = xx + 16;
    y2 = yy;
}

void LinkElm::draw(Graphics &g) {
    g.save();
    g.setFont(Font("SansSerif", 0, size));
    std::string s = Locale::LS(text);
    double w = std::trunc(g.measureWidth(s));
    double h = size;
    bool hl = needsHighlight();
    if (textStyle) {
        g.setColor(hl ? selectColor : app->isPrintable() ? linkColorPrint : linkColor);
        g.drawString(s, x, y);
        g.drawLine(x, y + 3, x + w, y + 3);
        setBbox(x, y - h, x + w, y + 4);
    } else {
        // button: padded, rounded box around the text
        double px = std::trunc(h / 2), py = std::trunc(h / 3);
        double bx = x - px, by = y - h - py + 2;
        double bw = w + 2 * px, bh = h + 2 * py;
        double r = 4;
        g.beginPath();
        g.moveTo(bx + r, by);
        g.lineTo(bx + bw - r, by);
        g.arc(bx + bw - r, by + r, r, -M_PI / 2, 0);
        g.lineTo(bx + bw, by + bh - r);
        g.arc(bx + bw - r, by + bh - r, r, 0, M_PI / 2);
        g.lineTo(bx + r, by + bh);
        g.arc(bx + r, by + bh - r, r, M_PI / 2, M_PI);
        g.lineTo(bx, by + r);
        g.arc(bx + r, by + r, r, M_PI, 3 * M_PI / 2);
        g.closePath();
        g.setColor(Color("#e7e7e7"));
        g.fill();
        g.setLineWidth(hl ? 3 : 1);
        g.setColor(hl ? selectColor : Color("#888888"));
        g.stroke();
        g.setColor(Color("#000000"));
        g.drawString(s, x, y);
        setBbox(bx, by, bx + bw, by + bh);
    }
    x2 = (int) (boundingBox.x + boundingBox.width);
    y2 = (int) (boundingBox.y + boundingBox.height);
    g.restore();
}

std::optional<EditInfo> LinkElm::getEditInfo(int n) {
    if (n == 0) {
        EditInfo ei("Text", 0, -1, -1);
        ei.text = text;
        return ei;
    }
    if (n == 1) {
        EditInfo ei("URL (https:// or relative path)", 0, -1, -1);
        ei.text = url;
        return ei;
    }
    if (n == 2) {
        EditInfo ei("Opens In", 0, -1, -1);
        ei.choice = Choice();
        ei.choice->add("New Tab");
        ei.choice->add("Same Tab");
        ei.choice->add("Load Circuit");
        int idx = 0;
        for (int i = 0; i < 3; i++)
            if (openChoices[i] == opens)
                idx = i;
        ei.choice->select(idx);
        return ei;
    }
    if (n == 3) {
        EditInfo ei("Style", 0, -1, -1);
        ei.choice = Choice();
        ei.choice->add("Button");
        ei.choice->add("Link Text");
        ei.choice->select(textStyle ? 1 : 0);
        return ei;
    }
    if (n == 4)
        return EditInfo("Size", size, 5, 100);
    return std::nullopt;
}

void LinkElm::setEditValue(int n, EditInfo &ei) {
    if (n == 0)
        text = ei.textf->value;
    if (n == 1) {
        std::string u = ei.textf->value;
        u.erase(0, u.find_first_not_of(" \t\r\n"));
        u.erase(u.find_last_not_of(" \t\r\n") + 1);
        if (!u.empty() && !isAllowedUrl(u))
            app->alert(Locale::LS("Link must start with https:// or be a relative path."));
        else
            url = u;
    }
    if (n == 2) {
        int i = ei.choice->getSelectedIndex();
        opens = (i >= 0 && i < 3) ? openChoices[i] : OPEN_NEW_TAB;
    }
    if (n == 3)
        textStyle = ei.choice->getSelectedIndex() == 1;
    if (n == 4)
        size = (int) std::trunc(ei.value);
}

bool LinkElm::isAllowedUrl(const std::string &u) {
    static const std::regex https("^https://", std::regex::icase);
    static const std::regex scheme("^[a-z][a-z0-9+.-]*:", std::regex::icase);
    if (std::regex_search(u, https))
        return true;
    return !std::regex_search(u, scheme) && u.rfind("//", 0) != 0 && u.rfind("\\", 0) != 0;
}

void LinkElm::followLink() {
    if (url.empty() || !isAllowedUrl(url))
        return;
    app->followLink(url, opens, text);
}
