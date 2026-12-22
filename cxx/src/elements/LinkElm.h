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

#include "GraphicElm.h"

// A hyperlink: a button (or underlined text) that opens a reference document, e.g. an
// application note, a datasheet or a credit for the circuit's source.  Clicking it (a click, not
// a drag) follows the link, also in read-only mode; it is edited from the right-click menu, like
// a switch.
//
// URL: https://... or a path relative to the app's resources (as the circuit menus use, e.g.
// "applied/lm109.txt").  Anything else (http:, javascript:, ...) is refused.  New Tab and Same Tab
// open the URL in the browser; Load Circuit loads the file as a circuit, inside the app (Undo
// returns to the previous one).
class LinkElm : public GraphicElm {
public:
    ELM_CLASS(LinkElm)
    std::string text = "Datasheet";
    std::string url;
    // where the link opens.  (values are what's saved in the "same" attribute; 1 was the original
    // "Same Tab", which loaded relative links as circuits)
    static constexpr int OPEN_NEW_TAB = 0;
    static constexpr int OPEN_LOAD_CIRCUIT = 1;  // load the file as a circuit, here
    static constexpr int OPEN_SAME_TAB = 2;      // plain navigation
    int opens = OPEN_NEW_TAB;
    bool textStyle = false;  // false = button, true = underlined link text
    int size = 16;

    LinkElm(int xx, int yy) : GraphicElm(xx, yy) {}
    // saved as XML only (undumpXml)
    LinkElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &) : GraphicElm(xa, ya, xb, yb, f) {}

    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;
    int getDumpType() override { return 443; }
    bool isLinkElm() override { return true; }
    void drag(int xx, int yy) override;
    void draw(Graphics &g) override;
    std::optional<EditInfo> getEditInfo(int n) override;
    void setEditValue(int n, EditInfo &ei) override;
    std::string getElmType() override { return "link"; }
    void getInfo(std::vector<std::string> &arr) override {
        arr[0] = text;
        arr[1] = url;
    }
    bool canViewInScope() override { return false; }

    // https://..., or a relative path (no scheme, not //host)
    static bool isAllowedUrl(const std::string &u);
    void followLink();
};
