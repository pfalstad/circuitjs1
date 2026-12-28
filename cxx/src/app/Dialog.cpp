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

#include "Dialog.h"

#include <QAbstractButton>
#include <QAbstractScrollArea>
#include <QApplication>
#include <QGuiApplication>
#include <QHBoxLayout>
#include <QLabel>
#include <QLineEdit>
#include <QMouseEvent>
#include <QPainter>
#include <QPushButton>
#include <QStyleHints>
#include <QStyleOptionButton>
#include <QVBoxLayout>
#include <QWindow>
#include <cstdlib>

#include "CirSim.h"

const Dialog::Colors &Dialog::colors() {
    // these are the variables at the top of style.css
    static const Colors light = {"#ffffff", "#f0f2f5", "#e7ebf0", "#d5dae1", "#b4bcc7", "#1f2328", "#5b6470",
                                 "#a3aab3", "#0969da", "#dbeafe", QColor(9, 105, 218, 89), "#cf222e"};
    static const Colors dark = {"#2b2e34", "#33373e", "#3a3f47", "#3c4149", "#565c66", "#e6e8eb", "#a2a9b3",
                                "#646b75", "#4c9aff", QColor(76, 154, 255, 51), QColor(76, 154, 255, 115), "#ff7b72"};
    return CirSim::isDarkTheme() ? dark : light;
}

Dialog::Dialog(const QString &title, QWidget *parent, Qt::WindowFlags flags)
    : QDialog(parent, flags | Qt::FramelessWindowHint) {
    setWindowTitle(title);
    // (for the rounded corners)
    setAttribute(Qt::WA_TranslucentBackground);

    // margins include the 1 pixel border
    QVBoxLayout *main = new QVBoxLayout(this);
    main->setContentsMargins(0, 0, 0, 0);
    main->setSpacing(0);
    titleRow = new QHBoxLayout();
    titleRow->setContentsMargins(17, 11, 17, 8);
    titleRow->setSpacing(16);
    QLabel *titleLabel = new QLabel(title);
    titleLabel->setObjectName("dialogTitle");
    titleLabel->setTextFormat(Qt::PlainText);
    titleLabel->setIndent(0);
    titleLabel->setCursor(Qt::SizeAllCursor);
    titleRow->addWidget(titleLabel, 1, Qt::AlignTop);
    main->addLayout(titleRow);
    body = new QVBoxLayout();
    body->setContentsMargins(17, 0, 17, 15);
    body->setSpacing(0);
    main->addLayout(body, 1);

    Dialog::themeChanged();
    connect(QGuiApplication::styleHints(), &QStyleHints::colorSchemeChanged, this, [this] { themeChanged(); });
    // redraw the focus ring
    connect(qApp, &QApplication::focusChanged, this, [this] { update(); });
}

void Dialog::addTitleWidget(QWidget *w) {
    titleRow->setContentsMargins(17, 11, 13, 12);
    titleRow->addWidget(w, 0, Qt::AlignTop);
}

void Dialog::themeChanged() {
    const Colors &c = colors();
    QString css = R"(
        QLabel, QCheckBox, QRadioButton { color: @text; font-size: 13px; }
        QLabel#dialogTitle { font-size: 15px; font-weight: bold; padding-top: 4px; }
        QLabel#errorText { color: @danger; }
        QLabel#note { color: @muted; font-size: 11px; }
        QPushButton { color: @text; background: @raised; border: 1px solid @border; border-radius: 4px;
            font-size: 13px; padding: 3px 10px; min-height: 16px; }
        QPushButton[stepper="true"] { padding: 3px 0px; }
        QPushButton:hover:enabled { background: @hover; border-color: @strong; }
        QPushButton:pressed { background: @border; }
        QPushButton:focus { border-color: @accent; }
        QLineEdit, QPlainTextEdit, QComboBox { color: @text; background: @surface; border: 1px solid @strong;
            border-radius: 4px; font-size: 13px; }
        QLineEdit { padding: 3px 4px; min-height: 16px; max-height: 16px; }
        QComboBox { padding: 3px 6px; min-height: 18px; }
        QLineEdit:focus, QPlainTextEdit:focus, QComboBox:focus { border-color: @accent; }
        QCheckBox { padding: 3px 4px; spacing: 7px; }
        QCheckBox::indicator { width: 11px; height: 11px; border: 1px solid @muted; border-radius: 3px;
            background: @surface; }
        QCheckBox::indicator:checked { background: @accent; border-color: @accent; }
        QCheckBox::indicator:disabled { border-color: @border; }
        QCheckBox::indicator:checked:disabled { background: @disabled; border-color: @disabled; }
        QComboBox::drop-down { border: none; width: 18px; }
        QComboBox::down-arrow { image: none; }
        QComboBox QAbstractItemView { color: @text; background: @surface; border: 1px solid @border;
            selection-color: @text; selection-background-color: @subtle; }
        QLabel:disabled, QCheckBox:disabled, QRadioButton:disabled, QPushButton:disabled, QLineEdit:disabled,
            QPlainTextEdit:disabled, QComboBox:disabled { color: @disabled; }
        QToolButton { border: none; border-radius: 4px; background: transparent; }
        QToolButton:hover:enabled { background: @hover; }
    )";
    auto set = [&](const char *name, const QColor &col) {
        css.replace(name, QString("rgba(%1,%2,%3,%4)").arg(col.red()).arg(col.green()).arg(col.blue()).arg(col.alpha()));
    };
    set("@text", c.text);
    set("@danger", c.danger);
    set("@muted", c.textMuted);
    set("@raised", c.surfaceRaised);
    set("@border", c.border);
    set("@hover", c.hover);
    set("@strong", c.borderStrong);
    set("@accent", c.accent);
    set("@surface", c.surface);
    set("@subtle", c.accentSubtle);
    set("@disabled", c.textDisabled);
    setStyleSheet(css);
    update();
}

void Dialog::paintEvent(QPaintEvent *) {
    const Colors &c = colors();
    QPainter p(this);
    p.setRenderHint(QPainter::Antialiasing);
    p.setPen(c.border);
    p.setBrush(c.surface);
    p.drawRoundedRect(QRectF(rect()).adjusted(.5, .5, -.5, -.5), 8, 8);

    // the focused control's ring, which goes outside it, so a style sheet can't draw it.  Buttons
    // only have one when the focus got there with the keyboard
    QWidget *f = QApplication::focusWidget();
    if (f == nullptr || !isAncestorOf(f) || f->window() != this)
        return;
    bool input = qobject_cast<QLineEdit *>(f) || qobject_cast<QAbstractScrollArea *>(f);
    bool other = qobject_cast<QPushButton *>(f) || qobject_cast<QComboBox *>(f) ||
                 qobject_cast<QCheckBox *>(f);
    if (!input && !(other && testAttribute(Qt::WA_KeyboardFocusChange)))
        return;
    p.setPen(Qt::NoPen);
    p.setBrush(c.focusRing);
    p.drawRoundedRect(QRectF(QRect(f->mapTo(this, QPoint(0, 0)), f->size())).adjusted(-3, -3, 3, 3), 6, 6);
}

// (labels and other things that don't use the mouse pass these on to the dialog)
void Dialog::mousePressEvent(QMouseEvent *e) {
    QWidget *w = childAt(e->position().toPoint());
    // a disabled control passes on clicks too
    bool control = qobject_cast<QAbstractButton *>(w) || qobject_cast<QLineEdit *>(w) || qobject_cast<QComboBox *>(w) ||
                   (w && qobject_cast<QAbstractScrollArea *>(w->parentWidget()));
    dragging = false;
    dragPending = e->button() == Qt::LeftButton && !control;
    dragStart = e->globalPosition().toPoint();
    dragOrigPos = pos();
}

void Dialog::mouseMoveEvent(QMouseEvent *e) {
    QPoint d = e->globalPosition().toPoint() - dragStart;
    // small threshold so that clicking a link still works
    if (dragPending && (std::abs(d.x()) >= 3 || std::abs(d.y()) >= 3)) {
        dragPending = false;
        // let the system move it if it can (on Wayland, only it can)
        dragging = !(windowHandle() && windowHandle()->startSystemMove());
    }
    if (dragging)
        move(dragOrigPos + d);
}

void Dialog::mouseReleaseEvent(QMouseEvent *) { dragPending = dragging = false; }

void DialogCheckBox::paintEvent(QPaintEvent *e) {
    QCheckBox::paintEvent(e);
    if (!isChecked())
        return;
    QStyleOptionButton opt;
    initStyleOption(&opt);
    QPointF m = QRectF(style()->subElementRect(QStyle::SE_CheckBoxIndicator, &opt, this)).center();
    QPainter p(this);
    p.setRenderHint(QPainter::Antialiasing);
    p.setPen(QPen(Dialog::colors().surface, 1.8, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
    p.drawPolyline(QPolygonF({m + QPointF(-3, .2), m + QPointF(-.9, 2.4), m + QPointF(3.1, -2.4)}));
}

void DialogComboBox::paintEvent(QPaintEvent *e) {
    QComboBox::paintEvent(e);
    QPainter p(this);
    p.setRenderHint(QPainter::Antialiasing);
    const Dialog::Colors &c = Dialog::colors();
    p.setPen(QPen(isEnabled() ? c.text : c.textDisabled, 1.8, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
    QPointF m(width() - 11, height() / 2. + .5);
    p.drawPolyline(QPolygonF({m + QPointF(-3.5, -2), m + QPointF(0, 1.5), m + QPointF(3.5, -2)}));
}
