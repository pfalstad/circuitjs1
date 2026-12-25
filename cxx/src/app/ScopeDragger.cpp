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
#include "ScopeDragger.h"

#include <algorithm>
#include <memory>

#include "CirSim.h"
#include "core/ElementFactory.h"
#include "core/Graphics.h"
#include "core/Locale.h"
#include "core/Scope.h"
#include "core/ScopeManager.h"
#include "elements/ScopeElm.h"

void ScopeDragger::reset() {
    scope = nullptr;
    elm = nullptr;
    target.reset();
    active = cancelled = false;
}

void ScopeDragger::pressDocked(Scope *s) {
    reset();
    scope = s;
}

void ScopeDragger::pressUndocked(ScopeElm *e) {
    reset();
    scope = e->elmScope.get();
    elm = e;
    elmX = e->x;
    elmY = e->y;
}

bool ScopeDragger::mouseMoved(double x, double y) {
    if (cancelled)
        return true;
    if (scope == nullptr)
        return false;
    // it could have been deleted from the keyboard
    if (!exists() || app->stopMessage) {
        reset();
        return false;
    }
    mouseX = x;
    mouseY = y;
    if (elm != nullptr)
        active = dockArea().contains(x, y);
    else {
        const Rectangle &r = scope->rect;
        if (r.contains(x, y))
            active = false;
        else if (std::max({r.x - x, x - (r.x + r.width), r.y - y, y - (r.y + r.height)}) >= THRESHOLD)
            active = true;
    }
    target = active ? findTarget(x, y) : std::nullopt;
    return active;
}

bool ScopeDragger::drop() {
    Scope *s = scope;
    ScopeElm *e = elm;
    std::optional<Target> t = target;
    std::vector<Scope *> dockedScopes = docked();
    bool ok = active && s != nullptr && t && exists() &&
        (t->kind == Target::UNDOCK || t->kind == Target::COLUMN ||
         std::find(dockedScopes.begin(), dockedScopes.end(), t->scope) != dockedScopes.end());
    reset();
    if (!ok)
        return false;
    // (MouseManager saved the state for undo when the mouse was pressed)
    ScopeManager *sm = app->scopeManager;
    Layout::Columns cols = Layout::columns(dockedScopes);
    if (t->kind == Target::UNDOCK) {
        ScopeElm *se = static_cast<ScopeElm *>(ElementFactory::create("ScopeElm", t->x, t->y));
        // (s is the only one left out)
        se->setElmScope(std::move(sm->setColumns(Layout::without(cols, s)).at(0)));
        se->setPoints();
        app->elmList.push_back(se);
    } else {
        std::unique_ptr<Scope> owned;
        if (e != nullptr)
            owned = sm->removeScopeElm(e);
        // scopes in a column all have the same speed.  Change the one that was moved
        if (t->kind == Target::STACK && s->speed != t->scope->speed)
            s->setSpeed(t->scope->speed);
        Layout::Columns newCols = Layout::arrange(cols, s, *t);
        if (t->kind == Target::COMBINE)
            t->scope->combine(*s);
        // (frees s if it was combined)
        sm->setColumns(newCols, std::move(owned));
    }
    app->unsavedChanges = true;
    app->needAnalyze();  // need to rebuild scopeElmArr
    return true;
}

bool ScopeDragger::cancel() {
    if (!active)
        return false;
    // put an undocked scope back where it was
    if (elm != nullptr && exists())
        elm->move(elmX - elm->x, elmY - elm->y);
    reset();
    cancelled = true;
    return true;
}

std::vector<Scope *> ScopeDragger::docked() const {
    std::vector<Scope *> list;
    for (int i = 0; i < app->scopeManager->scopeCount; i++)
        list.push_back(app->scopeManager->scopes[i].get());
    return list;
}

bool ScopeDragger::exists() const {
    if (elm != nullptr)
        return std::find(app->elmList.begin(), app->elmList.end(), elm) != app->elmList.end();
    std::vector<Scope *> list = docked();
    return std::find(list.begin(), list.end(), scope) != list.end();
}

Rectangle ScopeDragger::dockArea() const {
    double h = app->scopeManager->scopeCount == 0 ? STRIP_HEIGHT : app->canvasHeight - app->circuitArea.height;
    return Rectangle(0, app->canvasHeight - h, app->canvasWidth, h);
}

std::optional<ScopeDragger::Target> ScopeDragger::findTarget(double x, double y) const {
    const MouseManager &mouse = app->mouse;
    if (elm == nullptr && app->circuitArea.contains(x, y)) {
        Target t{Target::UNDOCK};
        t.x = app->snapGrid(mouse.inverseTransformX(x) - UNDOCK_WIDTH / 2);
        t.y = app->snapGrid(mouse.inverseTransformY(y) - UNDOCK_HEIGHT / 2);
        return t;
    }
    if (!dockArea().contains(x, y))
        return std::nullopt;
    std::optional<Target> t = Layout::targetAt(Layout::columns(docked()), scope, x, y);
    if (!t)
        return std::nullopt;
    if (t->kind == Target::COMBINE) {
        // an X/Y plot has its own pair of plots, and would show the others' wrong
        if (scope->plot2d.enabled || t->scope->plot2d.enabled)
            return std::nullopt;
    } else if (elm != nullptr && app->scopeManager->isFull())
        return std::nullopt;
    return t;
}

void ScopeDragger::draw(Graphics &g) {
    if (scope == nullptr || cancelled || !exists())
        return;
    bool noneDocked = app->scopeManager->scopeCount == 0;
    // show where to dock an undocked scope as soon as it's moved
    bool showStrip = elm != nullptr && noneDocked && (elm->x != elmX || elm->y != elmY);
    if (!active && !showStrip)
        return;
    g.save();
    g.setFont(CircuitElm::unitsFont);

    Rectangle area = dockArea();
    if (noneDocked)
        drawZone(g, area.x + 2, area.y + 2, area.width - 4, area.height - 4, target.has_value());
    if (active) {
        // dim the scope being moved
        const Rectangle &r = scope->rect;
        g.setColor(app->isPrintable() ? "#fff" : "#000");
        g.setGlobalAlpha(0.6);
        g.fillRect(r.x, r.y, r.width, r.height);
    }
    if (active && !noneDocked)
        drawDockZones(g, area);
    if (target && target->kind == Target::UNDOCK) {
        const MouseManager &m = app->mouse;
        int x1 = m.transformX(target->x), y1 = m.transformY(target->y);
        drawZone(g, x1, y1, m.transformX(target->x + UNDOCK_WIDTH) - x1,
                 m.transformY(target->y + UNDOCK_HEIGHT) - y1, true);
    }
    // the others are clear from what's highlighted
    if (target && target->kind == Target::COMBINE)
        drawLabel(g, Locale::LS("Combine"), mouseX, mouseY - 24);
    g.setGlobalAlpha(1);
    g.restore();
}

void ScopeDragger::drawDockZones(Graphics &g, const Rectangle &area) {
    Layout::Columns cols = Layout::columns(docked());
    const Rectangle &last = cols.back()[0]->rect;
    double right = last.x + last.width + 4;
    bool full = elm != nullptr && app->scopeManager->isFull();
    // the space to the right of the scopes, unless this is already the last column
    if (!full && area.width - right > 20 && !(cols.back().size() == 1 && cols.back()[0] == scope))
        drawZone(g, right, area.y + 2, area.width - right - 2, area.height - 4, false);

    Scope *over = area.contains(mouseX, mouseY) ? Layout::scopeAt(cols, mouseX, mouseY) : nullptr;
    if (over != nullptr && over != scope) {
        const Rectangle &r = over->rect;
        double ew = Layout::edgeWidth(over), eh = Layout::edgeHeight(over);
        drawZone(g, r.x, r.y, ew, r.height, false);
        drawZone(g, r.x + r.width - ew, r.y, ew, r.height, false);
        drawZone(g, r.x + ew, r.y, r.width - ew * 2, eh, false);
        drawZone(g, r.x + ew, r.y + r.height - eh, r.width - ew * 2, eh, false);
    }

    // show the result, rather than the zone the mouse is in
    if (!target)
        return;
    if (target->kind == Target::COLUMN) {
        double x = target->index < (int) cols.size() ? std::max(cols[target->index][0]->rect.x - 8, 0.) : right - 2;
        drawZone(g, x, area.y, 6, area.height, true);
    } else if (target->kind == Target::STACK) {
        const Rectangle &r = target->scope->rect;
        drawZone(g, r.x, target->below ? r.y + r.height / 2 : r.y, r.width, r.height / 2, true);
    } else if (target->kind == Target::COMBINE) {
        const Rectangle &r = target->scope->rect;
        drawZone(g, r.x, r.y, r.width, r.height, true);
    }
}

// faint outline for a place to drop, or filled in if it's where the scope will go
void ScopeDragger::drawZone(Graphics &g, double x, double y, double w, double h, bool on) {
    g.setColor(CircuitElm::selectColor);
    if (on) {
        g.setGlobalAlpha(0.35);
        g.fillRect(x, y, w, h);
    }
    g.setGlobalAlpha(on ? 1 : 0.35);
    g.drawRect(x + 0.5, y + 0.5, w - 1, h - 1);
    g.setGlobalAlpha(1);
}

void ScopeDragger::drawLabel(Graphics &g, const std::string &s, double cx, double cy) {
    double w = g.measureWidth(s) + 12, h = 20;
    double x = std::max(2., std::min(cx - w / 2, app->canvasWidth - w - 2));
    double y = std::max(2., std::min(cy - h / 2, app->canvasHeight - h - 2));
    g.setColor(app->isPrintable() ? "#fff" : "#000");
    g.fillRect(x, y, w, h);
    g.setColor(CircuitElm::selectColor);
    g.drawRect(x + 0.5, y + 0.5, w - 1, h - 1);
    g.setColor(CircuitElm::whiteColor);
    g.drawString(s, x + 6, y + 14);
}
