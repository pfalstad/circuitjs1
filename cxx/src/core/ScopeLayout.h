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

#include <algorithm>
#include <optional>
#include <vector>

#include "Rectangle.h"

// Where a dragged scope would go in the docked scopes, and how they're arranged after it's
// dropped.  (Kept apart from ScopeDragger, and from Scope itself, so it can be tested alone.)

// T needs a position (column) and a rect
template <class T>
struct DockTarget {
    enum Kind {
        COLUMN,   // new column before the one at index
        STACK,    // above or below scope
        COMBINE,  // with scope
        UNDOCK    // at x, y in the circuit (ScopeDragger only)
    };
    Kind kind;
    int index = 0;
    T *scope = nullptr;
    bool below = false;
    int x = 0, y = 0;
};

template <class T>
class ScopeLayout {
public:
    using Columns = std::vector<std::vector<T *>>;
    using Target = DockTarget<T>;

    // the scopes in each column, top to bottom
    static Columns columns(const std::vector<T *> &scopes) {
        Columns cols;
        int pos = -1;
        for (T *s : scopes) {
            if (cols.empty() || s->position != pos)
                cols.emplace_back();
            pos = s->position;
            cols.back().push_back(s);
        }
        return cols;
    }

    // sizes of the zones along a scope's edges.  What's left in the middle is for combining
    static double edgeWidth(const T *s) { return std::min(60., s->rect.width / 4); }
    static double edgeHeight(const T *s) { return std::min(40., s->rect.height / 4); }

    // the scope at this point, not counting gaps between columns
    static T *scopeAt(const Columns &cols, double x, double y) {
        for (const auto &c : cols) {
            const Rectangle &r = c[0]->rect;
            if (x < r.x || x >= r.x + r.width)
                continue;
            for (T *s : c)
                if (y < s->rect.y + s->rect.height)
                    return s;
            // (rounding can leave a few pixels below the last one)
            return c.back();
        }
        return nullptr;
    }

    // what dropping src at this point (somewhere in the docked scopes' area) would do, or
    // nothing.  src may be one of the docked scopes or not.
    static std::optional<Target> targetAt(const Columns &cols, T *src, double x, double y) {
        T *s = scopeAt(cols, x, y);
        Target target{Target::COLUMN};
        if (s == nullptr) {
            // between columns, or to the right of them all
            for (const auto &c : cols)
                if (c[0]->rect.x + c[0]->rect.width <= x)
                    target.index++;
        } else if (s == src) {
            return std::nullopt;
        } else {
            int col = 0;
            while (!contains(cols[col], s))
                col++;
            double ew = edgeWidth(s), eh = edgeHeight(s);
            const Rectangle &r = s->rect;
            if (x < r.x + ew)
                target.index = col;
            else if (x >= r.x + r.width - ew)
                target.index = col + 1;
            else {
                target.scope = s;
                target.kind = Target::STACK;
                if (y < r.y + eh)
                    target.below = false;
                else if (y >= r.y + r.height - eh)
                    target.below = true;
                else {
                    target.kind = Target::COMBINE;
                    return target;
                }
            }
        }
        if (arrange(cols, src, target) == cols)
            return std::nullopt;
        return target;
    }

    // the columns without src
    static Columns without(const Columns &cols, const T *src) {
        Columns result = cols;
        for (auto &c : result)
            c.erase(std::remove(c.begin(), c.end(), src), c.end());
        return result;
    }

    // the columns after dropping src.  (When combining, src just goes away.)
    static Columns arrange(const Columns &cols, T *src, const Target &target) {
        Columns result = without(cols, src);
        if (target.kind == Target::COLUMN)
            result.insert(result.begin() + target.index, std::vector<T *>{src});
        else if (target.kind == Target::STACK) {
            for (auto &c : result) {
                auto it = std::find(c.begin(), c.end(), target.scope);
                if (it != c.end()) {
                    c.insert(it + (target.below ? 1 : 0), src);
                    break;
                }
            }
        }
        result.erase(std::remove_if(result.begin(), result.end(), [](const auto &c) { return c.empty(); }),
                     result.end());
        return result;
    }

private:
    static bool contains(const std::vector<T *> &c, const T *s) { return std::find(c.begin(), c.end(), s) != c.end(); }
};
