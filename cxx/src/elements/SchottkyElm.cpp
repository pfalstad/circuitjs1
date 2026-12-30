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

#include "SchottkyElm.h"

#include "../core/Graphics.h"
#include "../core/Locale.h"
#include "../core/StringTokenizer.h"

std::string SchottkyElm::lastSchottkyModelName = "default-schottky";

SchottkyElm::SchottkyElm(int xx, int yy) : DiodeElm(xx, yy) {
    modelName = lastSchottkyModelName;
    setup();
}

SchottkyElm::SchottkyElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st) : DiodeElm(xa, ya, xb, yb, f, st) {
    modelName = lastSchottkyModelName;
    setup();
}

void SchottkyElm::setPoints() {
    DiodeElm::setPoints();
    for (int i = 0; i != 2; i++) {
        interpPoint(cathode[i], cathode[1 - i], hooks[i][0], 0, -6);
        interpPoint(cathode[i], cathode[1 - i], hooks[i][1], .1875, -6);
    }
}

void SchottkyElm::drawDiode(Graphics &g) {
    DiodeElm::drawDiode(g);
    for (int i = 0; i != 2; i++) {
        drawThickLine(g, cathode[i], hooks[i][0]);
        drawThickLine(g, hooks[i][0], hooks[i][1]);
    }
}

void SchottkyElm::getInfo(std::vector<std::string> &arr) {
    DiodeElm::getInfo(arr);
    arr[0] = Locale::LS("Schottky diode") + " (" + modelName + ")";
}
