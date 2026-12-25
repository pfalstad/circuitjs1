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

#include "SearchScope.h"

#include <QAction>
#include <QActionGroup>
#include <QLineEdit>
#include <QMenu>
#include <QPainter>
#include <QPainterPath>
#include <QPixmap>
#include <algorithm>
#include <map>
#include <optional>

#include "CommandPaletteRegistry.h"
#include "core/Locale.h"
#include "core/Storage.h"

static const char *KEY = "componentSearchScope";
static const char *scopeNames[] = {"all", "components", "menu", "circuits"};
static std::optional<SearchScopeSetting::Scope> current;
static std::map<int, std::function<void(SearchScopeSetting::Scope)>> &listeners() {
    static std::map<int, std::function<void(SearchScopeSetting::Scope)>> m;
    return m;
}
static int nextListenerId = 1;

static QString LSq(const char *s) { return QString::fromStdString(Locale::LS(s)); }

SearchScopeSetting::Scope SearchScopeSetting::get() {
    if (!current) {
        current = ALL;
        if (std::optional<std::string> s = Storage::localStorage->getItem(KEY))
            for (int i = 0; i < 4; i++)
                if (*s == scopeNames[i])
                    current = (Scope) i;
    }
    return *current;
}

void SearchScopeSetting::set(Scope scope) {
    current = scope;
    Storage::localStorage->setItem(KEY, scopeNames[scope]);
    // (copy, so a listener can unsubscribe)
    auto copy = listeners();
    for (auto &l : copy)
        l.second(scope);
}

int SearchScopeSetting::subscribe(std::function<void(Scope)> listener) {
    int id = nextListenerId++;
    listeners()[id] = std::move(listener);
    return id;
}

void SearchScopeSetting::unsubscribe(int id) { listeners().erase(id); }

const char *SearchScopeSetting::label(Scope scope) {
    static const char *labels[] = {"Search All", "Search Components", "Search Menu", "Search Circuits Menu"};
    return labels[scope];
}

const char *SearchScopeSetting::placeholder(Scope scope) {
    static const char *p[] = {"Search...", "Search components...", "Search menu...", "Search circuits..."};
    return p[scope];
}

bool SearchScopeSetting::matches(Scope scope, const PaletteCommand *cmd) {
    const auto &comps = CommandPaletteRegistry::componentCommands;
    bool isComponent = std::find(comps.begin(), comps.end(), cmd) != comps.end();
    switch (scope) {
    case COMPONENTS: return isComponent;
    case CIRCUITS: return cmd->category == "Circuits";
    case MENU: return cmd->category != "Circuits" && !isComponent;
    default: return true;
    }
}

// funnel icon; highlighted when the search is narrowed
static QIcon funnelIcon(bool active) {
    qreal dpr = 2;
    QPixmap pm(QSize(16, 16) * dpr);
    pm.setDevicePixelRatio(dpr);
    pm.fill(Qt::transparent);
    QPainter p(&pm);
    p.setRenderHint(QPainter::Antialiasing);
    QPainterPath path;
    path.moveTo(2.5, 3);
    path.lineTo(13.5, 3);
    path.lineTo(9.5, 8);
    path.lineTo(9.5, 12.5);
    path.lineTo(6.5, 14);
    path.lineTo(6.5, 8);
    path.closeSubpath();
    QColor c = active ? QColor("#2f7de1") : QColor("#888888");
    if (active)
        p.fillPath(path, QColor(47, 125, 225, 70));
    p.setPen(QPen(c, 1.4, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
    p.drawPath(path);
    return QIcon(pm);
}

void SearchScopeSetting::addFilterButton(QLineEdit *edit, std::function<void()> onPicked) {
    QAction *button = edit->addAction(funnelIcon(get() != ALL), QLineEdit::TrailingPosition);
    auto update = [button](Scope scope) {
        button->setIcon(funnelIcon(scope != ALL));
        button->setToolTip(LSq(label(scope)));
    };
    update(get());
    int id = subscribe(update);
    QObject::connect(edit, &QObject::destroyed, [id] { unsubscribe(id); });
    QObject::connect(button, &QAction::triggered, edit, [edit, onPicked] {
        QMenu menu(edit);
        QActionGroup group(&menu);
        for (int i = 0; i < 4; i++) {
            QAction *a = menu.addAction(LSq(label((Scope) i)));
            a->setCheckable(true);
            a->setChecked(get() == i);
            a->setData(i);
            group.addAction(a);
        }
        QAction *picked = menu.exec(edit->mapToGlobal(QPoint(edit->width() - menu.sizeHint().width(), edit->height())));
        if (picked != nullptr) {
            set((Scope) picked->data().toInt());
            edit->setFocus();
            onPicked();
        }
    });
}
