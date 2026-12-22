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

#include "ComponentSearch.h"

#include <QKeyEvent>
#include <QListWidget>
#include <QStyledItemDelegate>
#include <QTimer>

#include "CirSim.h"
#include "CommandPalette.h"
#include "CommandPaletteRegistry.h"
#include "core/Locale.h"
#include "SearchScope.h"

static QString LSq(const char *s) { return QString::fromStdString(Locale::LS(s)); }

ComponentSearch::ComponentSearch(CirSim *a) : app(a) {
    setClearButtonEnabled(true);
    SearchScopeSetting::addFilterButton(this, [this] { refresh(); });
    applyScope(SearchScopeSetting::get());
    scopeListener = SearchScopeSetting::subscribe([this](SearchScopeSetting::Scope s) { applyScope(s); });
    setFixedWidth(200);
    setStyleSheet("QLineEdit { border: 1px solid palette(mid); border-radius: 3px; padding: 3px 6px;"
                  "  background: palette(base); color: palette(text); }");

    list = new QListWidget(nullptr);
    list->setWindowFlags(Qt::ToolTip | Qt::FramelessWindowHint);
    list->setAttribute(Qt::WA_ShowWithoutActivating);
    list->setFocusPolicy(Qt::NoFocus);
    list->setMouseTracking(true);
    list->setStyleSheet("QListWidget { border: 1px solid palette(mid); background: palette(base); outline: none; }");
    list->setItemDelegate(createPaletteItemDelegate(list, LIST_WIDTH));
    list->setHorizontalScrollBarPolicy(Qt::ScrollBarAlwaysOff);
    connect(list, &QListWidget::itemClicked, this, [this](QListWidgetItem *item) {
        select(item->data(Qt::UserRole + 100).toInt());
    });
    connect(this, &QLineEdit::textEdited, this, [this] { refresh(); });
    // (the clear button changes the text without textEdited)
    connect(this, &QLineEdit::textChanged, this, [this](const QString &t) {
        if (t.isEmpty())
            hideList();
    });
}

ComponentSearch::~ComponentSearch() {
    SearchScopeSetting::unsubscribe(scopeListener);
    delete list;
}

void ComponentSearch::applyScope(SearchScopeSetting::Scope scope) {
    QString placeholder = LSq(SearchScopeSetting::placeholder(scope));
    setAccessibleName(placeholder);
    // Mention the "/" shortcut for the full search (command palette), unless the user bound
    // "/" to something else.
    if (app->slashOpensPalette())
        placeholder += "  " + LSq("(or press /)");
    setPlaceholderText(placeholder);
}

void ComponentSearch::focusInEvent(QFocusEvent *e) {
    QLineEdit::focusInEvent(e);
    refresh();
}

void ComponentSearch::focusOutEvent(QFocusEvent *e) {
    QLineEdit::focusOutEvent(e);
    // Delay so a click on a result still lands before the list is hidden.
    QTimer::singleShot(150, this, [this] {
        if (!hasFocus())
            hideList();
    });
}

void ComponentSearch::keyPressEvent(QKeyEvent *e) {
    switch (e->key()) {
    case Qt::Key_Down:
        moveSelection(1);
        return;
    case Qt::Key_Up:
        moveSelection(-1);
        return;
    case Qt::Key_Return:
    case Qt::Key_Enter:
        select(selected);
        return;
    case Qt::Key_Escape:
        clear();
        return;
    default:
        QLineEdit::keyPressEvent(e);
    }
}

void ComponentSearch::refresh() {
    QString query = text().trimmed();
    if (query.isEmpty()) {
        hideList();
        return;
    }
    int max = MAX_RESULTS;
    std::vector<Section> sections;
    switch (SearchScopeSetting::get()) {
    case SearchScopeSetting::COMPONENTS:
        sections.push_back({nullptr, CommandPaletteRegistry::searchComponents(query, max)});
        break;
    case SearchScopeSetting::MENU:
        sections.push_back({nullptr, CommandPaletteRegistry::searchMenu(query, max)});
        break;
    case SearchScopeSetting::CIRCUITS:
        sections.push_back({nullptr, CommandPaletteRegistry::searchCircuits(query, max)});
        break;
    default:
        sections.push_back({"Components", CommandPaletteRegistry::searchComponents(query, MAX_ALL_COMPONENTS)});
        sections.push_back({"Menu", CommandPaletteRegistry::searchMenu(query, MAX_ALL_MENU)});
        // Hundreds of circuits: wait for a couple of characters, like the palette.
        sections.push_back({"Circuits", query.size() >= CommandPaletteRegistry::MIN_CIRCUIT_QUERY_LEN
                                            ? CommandPaletteRegistry::searchCircuits(query, MAX_ALL_CIRCUITS)
                                            : std::vector<PaletteCommand *>()});
        break;
    }
    results.clear();
    for (const Section &sec : sections)
        results.insert(results.end(), sec.cmds.begin(), sec.cmds.end());
    selected = 0;
    render(query, sections);
}

void ComponentSearch::render(const QString &query, const std::vector<Section> &sections) {
    list->clear();
    resultRows.clear();
    if (results.empty()) {
        QString msg = LSq(SearchScopeSetting::get() == SearchScopeSetting::COMPONENTS ? "No matching components" : "No matches");
        QListWidgetItem *item = new QListWidgetItem(msg);
        item->setData(PALETTE_ROLE_HTML, "<i style='color:#888'>" + msg.toHtmlEscaped() + "</i>");
        item->setFlags(Qt::NoItemFlags);
        list->addItem(item);
    }
    int i = 0;
    for (const Section &sec : sections) {
        if (sec.cmds.empty())
            continue;
        if (sec.title != nullptr) {
            QString title = LSq(sec.title);
            QListWidgetItem *head = new QListWidgetItem(title);
            head->setData(PALETTE_ROLE_HTML, "<small style='color:#888'><b>" + title.toUpper().toHtmlEscaped() + "</b></small>");
            head->setFlags(Qt::NoItemFlags);
            list->addItem(head);
        }
        for (PaletteCommand *cmd : sec.cmds) {
            // Component entries carry the plain element name, no "Mode: " prefix like the
            // command palette.  (The labels and hints are translated already.)
            QListWidgetItem *item = new QListWidgetItem(cmd->label);
            item->setData(PALETTE_ROLE_HTML, CommandPaletteRegistry::highlightMatch(cmd->label, query));
            if (!cmd->hint.isEmpty())
                item->setData(PALETTE_ROLE_HINT, cmd->hint);
            item->setData(Qt::UserRole + 100, i++);
            resultRows.push_back(list->count());
            list->addItem(item);
        }
    }
    if (!results.empty())
        list->setCurrentRow(resultRows[selected]);
    int h = 0;
    for (int i = 0; i < list->count(); i++)
        h += list->sizeHintForRow(i);
    list->setFixedSize(std::max(LIST_WIDTH, width()), h + 2 * list->frameWidth());
    // right-aligned with the field, below it
    QPoint p = mapToGlobal(QPoint(width() - list->width(), height() + 2));
    list->move(p);
    list->show();
    list->raise();
}

void ComponentSearch::moveSelection(int delta) {
    if (results.empty())
        return;
    selected += delta;
    if (selected < 0)
        selected = (int) results.size() - 1;
    if (selected >= (int) results.size())
        selected = 0;
    list->setCurrentRow(resultRows[selected]);
    list->scrollToItem(list->currentItem());
}

void ComponentSearch::select(int index) {
    if (index < 0 || index >= (int) results.size())
        return;
    PaletteCommand *cmd = results[index];
    clear();
    CommandPalette::execute(cmd);
}

void ComponentSearch::clear() {
    QLineEdit::clear();
    hideList();
    clearFocus();
    app->focusCanvas();
}

void ComponentSearch::hideList() {
    list->hide();
    list->clear();
    results.clear();
    selected = 0;
}
