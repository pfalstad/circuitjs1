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

#include <optional>
#include <string>
#include <vector>

#include "core/Rectangle.h"
#include "core/ScopeLayout.h"

class CirSim;
class Graphics;
class Scope;
class ScopeElm;

// Dragging scopes to rearrange, combine, dock and undock them.
//
// Dragging inside a docked scope measures time.  Once the mouse gets far enough outside it, the
// drag moves the scope instead, until the mouse goes back in.  An undocked scope is an element,
// which is moved by MouseManager as usual, but it's docked if the mouse is over the docked scopes
// (or the strip at the bottom, if there aren't any) when it's dropped.
class ScopeDragger {
public:
    // how far outside the scope to go before it's a move, so overshooting the end of a
    // measurement doesn't rearrange the scopes
    static constexpr int THRESHOLD = 16;
    // height of the place to dock a scope, when there are no docked scopes
    static constexpr int STRIP_HEIGHT = 50;
    // size of a new undocked scope, in grid coordinates (the default size of a ScopeElm)
    static constexpr int UNDOCK_WIDTH = 128;
    static constexpr int UNDOCK_HEIGHT = 64;

    explicit ScopeDragger(CirSim *app) : app(app) {}

    bool isActive() const { return active; }
    bool isCancelled() const { return cancelled; }

    void reset();
    // mouse was pressed in a docked scope
    void pressDocked(Scope *s);
    // mouse was pressed on an undocked scope
    void pressUndocked(ScopeElm *e);
    // Returns true if the mouse is moving the scope around (or not doing anything because the drag
    // was cancelled), so the caller should ignore it.
    bool mouseMoved(double x, double y);
    // Finish the drag.  Returns true if the scopes were changed.
    bool drop();
    // Returns true if there was a drag to cancel.
    bool cancel();
    // Show where the scope can be dropped, and what will happen.  (In screen coordinates)
    void draw(Graphics &g);

private:
    using Layout = ScopeLayout<Scope>;
    using Target = Layout::Target;

    std::vector<Scope *> docked() const;
    bool exists() const;
    // where an undocked scope can be dropped to dock it
    Rectangle dockArea() const;
    std::optional<Target> findTarget(double x, double y) const;
    void drawDockZones(Graphics &g, const Rectangle &area);
    void drawZone(Graphics &g, double x, double y, double w, double h, bool on);
    void drawLabel(Graphics &g, const std::string &s, double cx, double cy);

    CirSim *app;
    Scope *scope = nullptr;
    // the element being dragged, if the scope is undocked, and where it started
    ScopeElm *elm = nullptr;
    int elmX = 0, elmY = 0;
    // the drag is moving the scope into, within, or out of the docked scopes
    bool active = false;
    // escape was pressed.  Ignore the mouse until the button is released
    bool cancelled = false;
    std::optional<Target> target;
    double mouseX = 0, mouseY = 0;
};
