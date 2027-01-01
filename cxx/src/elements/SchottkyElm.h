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

#include <array>

#include "DiodeElm.h"

// a diode with a Schottky model, and its own symbol
class SchottkyElm : public DiodeElm {
public:
    ELM_CLASS(SchottkyElm)
    static std::string lastSchottkyModelName;
    // the ends of the cathode, bent into an S.  Each is the bend and then the tip
    std::array<std::array<Point, 2>, 2> hooks;

    SchottkyElm(int xx, int yy);
    SchottkyElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st);

    int getDumpType() override { return 0; }
    std::string getXmlDumpType() override { return "Schottky"; }
    void setPoints() override;
    void drawDiode(Graphics &g) override;
    std::string getElmType() override { return "Schottky diode"; }
    void getInfo(std::vector<std::string> &arr) override;
    int getShortcut() override { return 0; }
    void setLastModelName(const std::string &n) override { lastSchottkyModelName = n; }
};
