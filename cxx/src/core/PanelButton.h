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

#include <functional>
#include <string>
#include <vector>

// a button an element puts in the side panel (TS: a <button> added with
// addWidgetToVerticalPanel(), e.g. the audio output's "Play Audio").  The UI shows it
// with a widget of its own (SimApp::addButton()).
struct PanelButton {
    std::string label;
    // all the labels it can have, if it changes.  The UI makes the button wide enough for any of
    // them, so that nothing moves when it does
    std::vector<std::string> labels;
    std::function<void()> onClick;
    // if set, there's a volume slider beside the button, from 0 to 1
    std::function<void(double)> onVolume;
    double volume = 1;
    void *widget = nullptr;  // the UI's widget for this button
};
