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

#include <QString>
#include <functional>

class QLineEdit;
struct PaletteCommand;

// What the search UIs (toolbar field and command palette) look through.  One setting shared by
// both, remembered across sessions.  (SearchScope.ts)
class SearchScopeSetting {
public:
    enum Scope { ALL, COMPONENTS, MENU, CIRCUITS };

    static Scope get();
    static void set(Scope scope);
    // returns an id for unsubscribe()
    static int subscribe(std::function<void(Scope)> listener);
    static void unsubscribe(int id);

    static const char *label(Scope scope);        // entry in the filter popup
    static const char *placeholder(Scope scope);  // input placeholder while this scope is active
    // whether a command belongs to a scope (used to filter the palette's Recent list)
    static bool matches(Scope scope, const PaletteCommand *cmd);

    // Funnel button inside the field, with the scope popup.  onPicked runs after the user picks
    // a scope; the button follows changes made elsewhere.
    static void addFilterButton(QLineEdit *edit, std::function<void()> onPicked);
};
